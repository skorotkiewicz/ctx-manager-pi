# Build + install with make, uninstall with make uninstall

CC       = gcc
CFLAGS   = -O2 -pthread
TARGET   = installer
SRC      = installer.c

PREFIX   = $(HOME)/.pi/agent
EXT_DIR  = $(PREFIX)/extensions
SKILL_DIR = $(PREFIX)/skills

.PHONY: all build install uninstall clean

all: build

build: $(TARGET)

$(TARGET): $(SRC)
    $(CC) $(CFLAGS) -o $(TARGET) $(SRC)

install: build
    @echo "Installing ctx-manager..."
    mkdir -p $(EXT_DIR)
    mkdir -p $(SKILL_DIR)
    cp ext/ctx-manager.ts $(EXT_DIR)/ctx-manager.ts
    cp -r skills/ctx-manager $(SKILL_DIR)/ctx-manager
    @echo "Done."

uninstall:
    @echo "Uninstalling ctx-manager..."
    rm -f $(EXT_DIR)/ctx-manager.ts
    rm -rf $(SKILL_DIR)/ctx-manager
    @echo "Done."

clean:
    rm -f $(TARGET)

# High-performance C installer fallback:
# ./installer install
# ./installer uninstall
