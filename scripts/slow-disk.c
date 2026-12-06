// A slow disk, for scripts/slow-pc.sh: loaded into the app with LD_PRELOAD,
// it makes reading and writing files take as long as they would on a worn
// hard disk or a cheap memory card. Only regular files are slowed: pipes,
// sockets and the terminal are left alone, so the window still talks to its
// processes at full speed.
//
//   SLOW_DISK_WRITE  bytes a second written (default 2,000,000)
//   SLOW_DISK_READ   bytes a second read (default 10,000,000)
//   SLOW_DISK_SEEK   milliseconds for each open, sync and rename (default 25)
//
// Build: cc -O2 -shared -fPIC -o slow-disk.so slow-disk.c -ldl
#define _GNU_SOURCE
#include <dlfcn.h>
#include <fcntl.h>
#include <stdarg.h>
#include <stdlib.h>
#include <sys/stat.h>
#include <sys/types.h>
#include <sys/uio.h>
#include <time.h>
#include <unistd.h>

static long rate(const char *name, long fallback) {
  const char *v = getenv(name);
  long n = v ? atol(v) : 0;
  return n > 0 ? n : fallback;
}

static void nap(double seconds) {
  if (seconds <= 0) return;
  struct timespec t = {(time_t)seconds, (long)((seconds - (time_t)seconds) * 1e9)};
  nanosleep(&t, NULL);
}

static int on_disk(int fd) {
  struct stat s;
  return fstat(fd, &s) == 0 && S_ISREG(s.st_mode);
}

static void wrote(int fd, ssize_t n) {
  if (n > 0 && on_disk(fd)) nap((double)n / rate("SLOW_DISK_WRITE", 2000000));
}
static void did_read(int fd, ssize_t n) {
  if (n > 0 && on_disk(fd)) nap((double)n / rate("SLOW_DISK_READ", 10000000));
}
static void seek(void) { nap(rate("SLOW_DISK_SEEK", 25) / 1000.0); }

#define REAL(name) ((__typeof__(&name))dlsym(RTLD_NEXT, #name))

ssize_t write(int fd, const void *buf, size_t n) {
  ssize_t r = REAL(write)(fd, buf, n);
  wrote(fd, r);
  return r;
}
ssize_t pwrite(int fd, const void *buf, size_t n, off_t at) {
  ssize_t r = REAL(pwrite)(fd, buf, n, at);
  wrote(fd, r);
  return r;
}
ssize_t writev(int fd, const struct iovec *v, int count) {
  ssize_t r = REAL(writev)(fd, v, count);
  wrote(fd, r);
  return r;
}
ssize_t read(int fd, void *buf, size_t n) {
  ssize_t r = REAL(read)(fd, buf, n);
  did_read(fd, r);
  return r;
}
ssize_t pread(int fd, void *buf, size_t n, off_t at) {
  ssize_t r = REAL(pread)(fd, buf, n, at);
  did_read(fd, r);
  return r;
}
// (A copy made inside the kernel, as Rust's fs::copy and cp make it.)
ssize_t copy_file_range(int in, off_t *in_at, int out, off_t *out_at, size_t n, unsigned flags) {
  ssize_t r = REAL(copy_file_range)(in, in_at, out, out_at, n, flags);
  wrote(out, r);
  return r;
}
int fsync(int fd) {
  if (on_disk(fd)) seek();
  return REAL(fsync)(fd);
}
int fdatasync(int fd) {
  if (on_disk(fd)) seek();
  return REAL(fdatasync)(fd);
}
int rename(const char *from, const char *to) {
  seek();
  return REAL(rename)(from, to);
}

// Opening a file in the home folder (the library, the settings): a seek.
// Not the system's own files, which a slow computer has read before.
static int ours(const char *path) {
  const char *home = getenv("HOME");
  size_t n = home ? __builtin_strlen(home) : 0;
  return path && n && __builtin_strncmp(path, home, n) == 0;
}
int open(const char *path, int flags, ...) {
  mode_t mode = 0;
  if (flags & (O_CREAT | O_TMPFILE)) {
    va_list a;
    va_start(a, flags);
    mode = va_arg(a, mode_t);
    va_end(a);
  }
  if (ours(path)) seek();
  return REAL(open)(path, flags, mode);
}
int open64(const char *path, int flags, ...) {
  mode_t mode = 0;
  if (flags & (O_CREAT | O_TMPFILE)) {
    va_list a;
    va_start(a, flags);
    mode = va_arg(a, mode_t);
    va_end(a);
  }
  if (ours(path)) seek();
  return REAL(open64)(path, flags, mode);
}
int openat(int dir, const char *path, int flags, ...) {
  mode_t mode = 0;
  if (flags & (O_CREAT | O_TMPFILE)) {
    va_list a;
    va_start(a, flags);
    mode = va_arg(a, mode_t);
    va_end(a);
  }
  if (ours(path)) seek();
  return REAL(openat)(dir, path, flags, mode);
}
