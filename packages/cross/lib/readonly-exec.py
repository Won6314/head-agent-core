"""Run a command under Landlock, granting writes only to named directories and files."""
import ctypes as c
import os
import stat
import struct
import sys

# Linux 6.8, Landlock ABI 4 (linux/landlock.h).
CREATE, ADD, RESTRICT = 444, 445, 446
VERSION, PATH_BENEATH, NO_NEW_PRIVS = 1, 1, 38
# WRITE_FILE and all bits from REMOVE_DIR through TRUNCATE (including REFER).
WRITES = (1 << 1) | sum(1 << bit for bit in range(4, 15))
# A rule on a file (/dev/null) takes only WRITE_FILE and TRUNCATE; directory rights there are EINVAL.
FILE_WRITES = (1 << 1) | (1 << 14)
libc = c.CDLL(None, use_errno=True)


def check(result):
    if result < 0:
        raise OSError(c.get_errno(), os.strerror(c.get_errno()))
    return result


def run(args):
    split = args.index("--")
    command = args[split + 1:]
    if not command or sys.platform != "linux" or os.uname().machine not in ("x86_64", "aarch64"):
        raise ValueError("expected writable_path... -- command... on Linux")
    if check(libc.syscall(CREATE, None, 0, VERSION)) < 4:
        raise RuntimeError("Landlock ABI 4 required")
    mask = c.c_uint64(WRITES)
    rules = check(libc.syscall(CREATE, c.byref(mask), c.sizeof(mask), 0))
    for writable in args[:split]:
        fd = os.open(writable, os.O_PATH)
        try:
            rights = WRITES if stat.S_ISDIR(os.fstat(fd).st_mode) else FILE_WRITES
            check(libc.syscall(ADD, rules, PATH_BENEATH, struct.pack("=Qi", rights, fd), 0))
        finally:
            os.close(fd)
    check(libc.prctl(NO_NEW_PRIVS, 1, 0, 0, 0))
    check(libc.syscall(RESTRICT, rules, 0))
    os.close(rules)
    os.execvp(command[0], command)


try:
    run(sys.argv[1:])
except Exception as error:
    print(f"readonly-exec: {error}", file=sys.stderr)
    sys.exit(3)
