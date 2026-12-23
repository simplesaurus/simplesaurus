// Starting other programs (git, the local AI helper, a shell) from the app.
//
// The app is a window program. On Windows, a console program started by a
// window program gets a console window of its own unless it is started
// without one: a black window that stays up as long as the helper runs,
// and one that flashes (taking the keyboard) for each git command of every
// sync. Redirecting the program's output doesn't prevent it. So every
// program the app starts goes through `quiet` (a test in lib.rs checks).

use std::process::Command;

/// Windows: start without a console window.
#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;
/// Windows: below the app's own priority, so typing comes first.
#[cfg(windows)]
const BELOW_NORMAL_PRIORITY_CLASS: u32 = 0x0000_4000;

/// `cmd`, started with no console window of its own.
pub fn quiet(mut cmd: Command) -> Command {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    #[cfg(not(windows))]
    let _ = &mut cmd;
    cmd
}

/// How far work behind the window stands back (0 is the window's own
/// priority, 19 the lowest). The local AI helper gives itself the same.
#[cfg(unix)]
const BEHIND: libc::c_int = 10;

/// `cmd`, quiet and at low priority: long work that must not slow the
/// window (the local AI helper, git's syncing, add-ons' programs). What it
/// starts in turn has the same priority.
pub fn background(mut cmd: Command) -> Command {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(CREATE_NO_WINDOW | BELOW_NORMAL_PRIORITY_CLASS);
    }
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        // SAFETY: runs in the new process before the program starts, and
        // makes one system call: no memory is allocated, no lock is taken.
        // If it is refused the program runs at the usual priority.
        unsafe {
            cmd.pre_exec(|| {
                libc::setpriority(libc::PRIO_PROCESS, 0, BEHIND);
                Ok(())
            });
        }
    }
    cmd
}

/// This thread gives way to the window. Only for a thread made for one
/// piece of work: a program can't raise a priority again, so a thread that
/// is used for something else after would stay slow. (Linux only: elsewhere
/// the system has no priority for a thread that is set this way.)
pub fn give_way() {
    #[cfg(target_os = "linux")]
    // SAFETY: setpriority on this thread's own id; no memory involved.
    unsafe {
        libc::setpriority(libc::PRIO_PROCESS, libc::syscall(libc::SYS_gettid) as libc::id_t, BEHIND);
    }
}

/// How many threads work behind the window may use on a computer with
/// `cores`: one is left for the window, and never more than eight.
pub fn threads_to_use(cores: usize) -> usize {
    cores.saturating_sub(1).clamp(1, 8)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_core_is_left_for_the_window() {
        assert_eq!([1, 2, 4, 9, 64].map(threads_to_use), [1, 1, 3, 8, 8]);
    }

    /// The niceness of a process or thread, from the system.
    #[cfg(target_os = "linux")]
    fn niceness(stat: &str) -> i32 {
        // (After the name, which is in brackets: field 19 of the line.)
        stat.rsplit(')').next().unwrap().split_whitespace().nth(16).unwrap().parse().unwrap()
    }

    #[test]
    #[cfg(target_os = "linux")]
    fn work_behind_the_window_stands_back_and_the_window_does_not() {
        let here = || niceness(&std::fs::read_to_string("/proc/thread-self/stat").unwrap());
        let before = here();
        // (Tests run at a lower priority still keep it: none can be raised.)
        let behind = before.max(BEHIND);
        let mut cat = Command::new("cat");
        cat.arg("/proc/self/stat");
        let out = background(cat).output().unwrap();
        assert_eq!(niceness(&String::from_utf8_lossy(&out.stdout)), behind);
        let thread = std::thread::spawn(move || {
            give_way();
            here()
        });
        assert_eq!(thread.join().unwrap(), behind);
        assert_eq!(here(), before);
    }
}
