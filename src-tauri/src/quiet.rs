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

/// `cmd`, quiet and at low priority: long work that must not slow the
/// window (the local AI helper, which lowers its own priority on Linux and
/// macOS; on Windows the priority is set where it is started).
pub fn background(mut cmd: Command) -> Command {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(CREATE_NO_WINDOW | BELOW_NORMAL_PRIORITY_CLASS);
    }
    #[cfg(not(windows))]
    let _ = &mut cmd;
    cmd
}
