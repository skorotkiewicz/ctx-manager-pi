/*
 * ctx-manager
 * High-performance C tool with pthread support.
 * Usage: ./installer   |  ./installer uninstall
 */

#define _GNU_SOURCE
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <errno.h>
#include <sys/stat.h>
#include <sys/types.h>
#include <fcntl.h>
#include <unistd.h>
#include <pthread.h>
#include <libgen.h>

#define CHUNK_SIZE (64 * 1024)
#define MAX_PATH 4096

typedef struct {
    const char *src;
    const char *dst;
    int         ok;
    char        err[256];
} copy_task_t;

typedef struct {
    const char *path;
    int         ok;
    char        err[256];
} remove_task_t;

static int ensure_dir(const char *path) {
    char tmp[MAX_PATH];
    char *p = NULL;
    size_t len;

    snprintf(tmp, sizeof(tmp), "%s", path);
    len = strlen(tmp);
    if (len > 0 && tmp[len - 1] == '/')
        tmp[len - 1] = '\0';

    for (p = tmp + 1; *p; p++) {
        if (*p == '/') {
            *p = '\0';
            if (mkdir(tmp, 0755) != 0 && errno != EEXIST)
                return -1;
            *p = '/';
        }
    }
    if (mkdir(tmp, 0755) != 0 && errno != EEXIST)
        return -1;
    return 0;
}

/*
 * Zero-copy file copy with kernel offload.
 * Tier 1: copy_file_range()  — Linux 4.5+, supports reflink/CoW (btrfs/xfs).
 * Tier 2: sendfile()          — Linux 2.6.33+, true zero-copy file->file.
 * Tier 3: read/write loop   — portable fallback.
 */
#include <sys/sendfile.h>

static off_t file_size(int fd) {
    struct stat st;
    if (fstat(fd, &st) != 0) return -1;
    return st.st_size;
}

static int copy_file_zero_copy(const char *src, const char *dst) {
    int fd_in = -1, fd_out = -1;
    int ret = -1;
    off_t remaining;
    ssize_t n;

    fd_in = open(src, O_RDONLY);
    if (fd_in < 0) return -1;

    fd_out = open(dst, O_WRONLY | O_CREAT | O_TRUNC, 0644);
    if (fd_out < 0) goto out;

    remaining = file_size(fd_in);
    if (remaining < 0) goto out;

    /* Tier 1: copy_file_range — best on modern Linux, may use reflink */
    while (remaining > 0) {
        n = copy_file_range(fd_in, NULL, fd_out, NULL, (size_t)remaining, 0);
        if (n < 0) {
            if (errno == EXDEV || errno == EINVAL) break; /* fallback */
            goto out;
        }
        if (n == 0) break;
        remaining -= n;
    }

    /* Tier 2: sendfile — kernel shuttle, no userspace buffer */
    if (remaining > 0) {
        while (remaining > 0) {
            n = sendfile(fd_out, fd_in, NULL, (size_t)remaining);
            if (n < 0) {
                if (errno == EINVAL || errno == ENOSYS) break; /* fallback */
                goto out;
            }
            if (n == 0) break;
            remaining -= n;
        }
    }

    /* Tier 3: read/write — last resort, uses 64KB stack buffer */
    if (remaining > 0) {
        char buf[CHUNK_SIZE];
        while (remaining > 0) {
            size_t to_read = (remaining < CHUNK_SIZE) ? (size_t)remaining : CHUNK_SIZE;
            n = read(fd_in, buf, to_read);
            if (n < 0) goto out;
            if (n == 0) break;
            if (write(fd_out, buf, (size_t)n) != n) goto out;
            remaining -= n;
        }
    }

    ret = 0;

out:
    if (fd_in >= 0) close(fd_in);
    if (fd_out >= 0) close(fd_out);
    return ret;
}

static void *copy_thread(void *arg) {
    copy_task_t *task = arg;
    char dst_dir[MAX_PATH];

    snprintf(dst_dir, sizeof(dst_dir), "%s", task->dst);
    dirname(dst_dir);

    if (ensure_dir(dst_dir) != 0) {
        snprintf(task->err, sizeof(task->err),
                 "mkdir %s: %s", dst_dir, strerror(errno));
        task->ok = 0;
        return NULL;
    }

    if (copy_file_zero_copy(task->src, task->dst) != 0) {
        snprintf(task->err, sizeof(task->err),
                 "copy %s -> %s: %s", task->src, task->dst, strerror(errno));
        task->ok = 0;
        return NULL;
    }

    task->ok = 1;
    return NULL;
}

static void *remove_thread(void *arg) {
    remove_task_t *task = arg;
    if (unlink(task->path) != 0 && errno != ENOENT) {
        snprintf(task->err, sizeof(task->err),
                 "unlink %s: %s", task->path, strerror(errno));
        task->ok = 0;
        return NULL;
    }
    task->ok = 1;
    return NULL;
}

static int do_install(const char *base_src) {
    const char *home = getenv("HOME");
    if (!home) {
        fprintf(stderr, "HOME not set\n");
        return 1;
    }

    char src_ext[MAX_PATH];
    char src_skill[MAX_PATH];
    char dst_ext[MAX_PATH];
    char dst_skill[MAX_PATH];

    snprintf(src_ext,   sizeof(src_ext),   "%s/ext/ctx-manager.ts", base_src);
    snprintf(src_skill, sizeof(src_skill), "%s/skills/ctx-manager/SKILL.md", base_src);
    snprintf(dst_ext,   sizeof(dst_ext),   "%s/.pi/agent/extensions/ctx-manager.ts", home);
    snprintf(dst_skill, sizeof(dst_skill), "%s/.pi/agent/skills/ctx-manager/SKILL.md", home);

    copy_task_t tasks[] = {
        { .src = src_ext,   .dst = dst_ext,   .ok = 0, .err = "" },
        { .src = src_skill, .dst = dst_skill, .ok = 0, .err = "" },
    };

    size_t n = sizeof(tasks) / sizeof(tasks[0]);
    pthread_t threads[n];

    printf("Installing ctx-manager (2 tasks, %zu threads)...\n", n);

    for (size_t i = 0; i < n; i++) {
        if (pthread_create(&threads[i], NULL, copy_thread, &tasks[i]) != 0) {
            fprintf(stderr, "pthread_create failed: %s\n", strerror(errno));
            copy_thread(&tasks[i]);
            threads[i] = pthread_self();
        }
    }

    for (size_t i = 0; i < n; i++) {
        if (!pthread_equal(threads[i], pthread_self()))
            pthread_join(threads[i], NULL);
    }

    int all_ok = 1;
    for (size_t i = 0; i < n; i++) {
        if (!tasks[i].ok) {
            fprintf(stderr, "FAIL: %s\n", tasks[i].err);
            all_ok = 0;
        } else {
            printf("OK:   %s -> %s\n", tasks[i].src, tasks[i].dst);
        }
    }

    return all_ok ? 0 : 1;
}

static int do_uninstall(void) {
    const char *home = getenv("HOME");
    if (!home) {
        fprintf(stderr, "HOME not set\n");
        return 1;
    }

    char dst_ext[MAX_PATH];
    char dst_skill[MAX_PATH];
    char dst_skill_dir[MAX_PATH];

    snprintf(dst_ext,       sizeof(dst_ext),       "%s/.pi/agent/extensions/ctx-manager.ts", home);
    snprintf(dst_skill,     sizeof(dst_skill),     "%s/.pi/agent/skills/ctx-manager/SKILL.md", home);
    snprintf(dst_skill_dir, sizeof(dst_skill_dir), "%s/.pi/agent/skills/ctx-manager", home);

    remove_task_t tasks[] = {
        { .path = dst_ext,   .ok = 0, .err = "" },
        { .path = dst_skill, .ok = 0, .err = "" },
    };

    size_t n = sizeof(tasks) / sizeof(tasks[0]);
    pthread_t threads[n];

    printf("Uninstalling ctx-manager (2 tasks, %zu threads)...\n", n);

    for (size_t i = 0; i < n; i++) {
        if (pthread_create(&threads[i], NULL, remove_thread, &tasks[i]) != 0) {
            fprintf(stderr, "pthread_create failed: %s\n", strerror(errno));
            remove_thread(&tasks[i]);
            threads[i] = pthread_self();
        }
    }

    for (size_t i = 0; i < n; i++) {
        if (!pthread_equal(threads[i], pthread_self()))
            pthread_join(threads[i], NULL);
    }

    int all_ok = 1;
    for (size_t i = 0; i < n; i++) {
        if (!tasks[i].ok) {
            fprintf(stderr, "FAIL: %s\n", tasks[i].err);
            all_ok = 0;
        } else {
            printf("OK:   removed %s\n", tasks[i].path);
        }
    }

    /* Also remove the now-empty skill directory */
    if (rmdir(dst_skill_dir) != 0 && errno != ENOENT) {
        fprintf(stderr, "FAIL: rmdir %s: %s\n", dst_skill_dir, strerror(errno));
        all_ok = 0;
    } else {
        printf("OK:   removed %s\n", dst_skill_dir);
    }

    return all_ok ? 0 : 1;
}

int main(int argc, char **argv) {
    const char *cmd = (argc > 1) ? argv[1] : "install";
    const char *src = (argc > 2) ? argv[2] : ".";

    if (strcmp(cmd, "install") == 0 || strcmp(cmd, "i") == 0) {
        printf("ctx-manager installer\n");
        printf("Source: %s\n", src);
        printf("Destination: ~/.pi/agent/\n\n");
        return do_install(src);
    }

    if (strcmp(cmd, "uninstall") == 0 || strcmp(cmd, "u") == 0 || strcmp(cmd, "remove") == 0) {
        printf("ctx-manager uninstaller\n");
        printf("Target: ~/.pi/agent/\n\n");
        return do_uninstall();
    }

    fprintf(stderr, "Usage: %s [install|uninstall] [source_dir]\n", argv[0]);
    fprintf(stderr, "  install   - copy extension + skill to ~/.pi/agent/\n");
    fprintf(stderr, "  uninstall - remove from ~/.pi/agent/\n");
    return 1;
}
