use std::os::windows::process::CommandExt;
use std::process::Command;
use std::thread;
use windows_sys::Win32::Foundation::{HWND, RECT};
use windows_sys::Win32::Graphics::Gdi::{
    CreateRoundRectRgn, GetMonitorInfoW, MonitorFromWindow, SetWindowRgn, MONITORINFO,
    MONITOR_DEFAULTTONEAREST,
};
use windows_sys::Win32::System::Threading::{AttachThreadInput, GetCurrentThreadId};
use windows_sys::Win32::UI::WindowsAndMessaging::{
    BringWindowToTop, CreateIconFromResourceEx, GetForegroundWindow, GetWindowLongW,
    GetWindowRect, GetWindowThreadProcessId, IsIconic, IsWindowVisible, SendMessageW,
    SetForegroundWindow, SetWindowLongW, SetWindowPos, ShowWindow, GWL_STYLE, HICON,
    HWND_NOTOPMOST, HWND_TOPMOST, ICON_BIG, ICON_SMALL, LR_DEFAULTCOLOR, SWP_FRAMECHANGED,
    SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SWP_NOZORDER, SWP_SHOWWINDOW, SW_HIDE, SW_RESTORE,
    WM_SETICON, WS_BORDER, WS_CAPTION, WS_DLGFRAME, WS_MAXIMIZEBOX, WS_MINIMIZEBOX, WS_POPUP,
    WS_SYSMENU, WS_THICKFRAME,
};

const CREATE_NO_WINDOW: u32 = 0x0800_0000;

/// 强行将浮窗置顶并拉到前台（通过 AttachThreadInput 绕过 Windows 前台锁限制）。
pub fn force_show_foreground(hwnd_raw: isize) {
    let hwnd = hwnd_raw as HWND;
    if hwnd.is_null() {
        return;
    }
    unsafe {
        let fg = GetForegroundWindow();
        let cur_tid = GetCurrentThreadId();
        let fg_tid = if fg.is_null() {
            0
        } else {
            GetWindowThreadProcessId(fg, std::ptr::null_mut())
        };

        let attached = fg_tid != 0 && fg_tid != cur_tid && AttachThreadInput(fg_tid, cur_tid, 1) != 0;
        ShowWindow(hwnd, SW_RESTORE);
        // 先瞬时置顶拉到最前，聚焦后立刻取消常驻置顶，方便切换到其他软件正常覆盖
        SetWindowPos(
            hwnd,
            HWND_TOPMOST,
            0,
            0,
            0,
            0,
            SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW,
        );
        BringWindowToTop(hwnd);
        SetForegroundWindow(hwnd);
        SetWindowPos(
            hwnd,
            HWND_NOTOPMOST,
            0,
            0,
            0,
            0,
            SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW,
        );
        if attached {
            AttachThreadInput(fg_tid, cur_tid, 0);
        }
    }
}

/// 浮窗是否真实可见（未隐藏、未最小化）。
pub fn is_window_visible(hwnd_raw: isize) -> bool {
    let hwnd = hwnd_raw as HWND;
    !hwnd.is_null() && unsafe { IsWindowVisible(hwnd) != 0 && IsIconic(hwnd) == 0 }
}



/// 直接调用 Win32 ShowWindow(SW_HIDE) 彻底隐藏浮窗。
pub fn hide_window(hwnd_raw: isize) {
    let hwnd = hwnd_raw as HWND;
    if !hwnd.is_null() {
        unsafe {
            ShowWindow(hwnd, SW_HIDE);
        }
    }
}

/// 播放选定的 Windows 原生柔和提示音（calendar / messaging / chimes / alarm / mute）。
pub fn play_chime(style: &str) {
    let wav = match style {
        "mute" => return,
        "messaging" => r"C:\Windows\Media\Windows Notify Messaging.wav",
        "chimes" => r"C:\Windows\Media\chimes.wav",
        "alarm" => r"C:\Windows\Media\Alarm02.wav",
        _ => r"C:\Windows\Media\Windows Notify Calendar.wav",
    };
    let wav = wav.to_string();
    thread::spawn(move || {
        let ps_cmd = format!("(New-Object Media.SoundPlayer '{wav}').PlaySync()");
        let _ = Command::new("powershell")
            .args(["-NoProfile", "-WindowStyle", "Hidden", "-Command", &ps_cmd])
            .creation_flags(CREATE_NO_WINDOW)
            .output();
    });
}

/// 剥离 Win10 原生边框/标题栏样式，彻底消除 1px 亮白边框与顶部残影。
pub fn strip_win_border_frame(hwnd_raw: isize) {
    let hwnd = hwnd_raw as HWND;
    if hwnd.is_null() {
        return;
    }
    unsafe {
        let style = GetWindowLongW(hwnd, GWL_STYLE);
        let strip = (WS_THICKFRAME | WS_BORDER | WS_DLGFRAME | WS_CAPTION | WS_SYSMENU | WS_MINIMIZEBOX | WS_MAXIMIZEBOX) as i32;
        SetWindowLongW(hwnd, GWL_STYLE, (style & !strip) | (WS_POPUP as i32));
        SetWindowPos(
            hwnd,
            std::ptr::null_mut(),
            0,
            0,
            0,
            0,
            SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED,
        );
    }
}

/// 按物理像素为窗口设置精准圆角裁剪区域（彻底切掉 Win10 顶部非客户区白角残影）。
pub fn apply_round_region(hwnd_raw: isize, radius_px: i32) {
    let hwnd = hwnd_raw as HWND;
    if hwnd.is_null() {
        return;
    }
    unsafe {
        let mut rc: RECT = std::mem::zeroed();
        if GetWindowRect(hwnd, &mut rc) != 0 {
            let w = rc.right - rc.left;
            let h = rc.bottom - rc.top;
            let d = (radius_px * 2).max(2);
            let rgn = CreateRoundRectRgn(0, 0, w + 1, h + 1, d, d);
            if !rgn.is_null() {
                SetWindowRgn(hwnd, rgn, 1);
            }
        }
    }
}

/// 全屏时清除圆角裁剪，恢复完整矩形。
pub fn clear_round_region(hwnd_raw: isize) {
    let hwnd = hwnd_raw as HWND;
    if !hwnd.is_null() {
        unsafe {
            SetWindowRgn(hwnd, std::ptr::null_mut(), 1);
        }
    }
}

static SAVED_WINDOW_RECT: std::sync::Mutex<Option<RECT>> = std::sync::Mutex::new(None);

/// 纯 Win32 无边框全屏切换：不碰 GWL_STYLE，杜绝 Win10 闪出经典标题栏/玻璃框。
pub fn set_borderless_fullscreen(hwnd_raw: isize, enable: bool, radius_px: i32, pinned: bool) {
    let hwnd = hwnd_raw as HWND;
    if hwnd.is_null() {
        return;
    }
    unsafe {
        if enable {
            let mut rc: RECT = std::mem::zeroed();
            if GetWindowRect(hwnd, &mut rc) != 0 {
                *SAVED_WINDOW_RECT.lock().unwrap() = Some(rc);
            }
            clear_round_region(hwnd_raw);
            let mon = MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST);
            let mut mi: MONITORINFO = std::mem::zeroed();
            mi.cbSize = std::mem::size_of::<MONITORINFO>() as u32;
            if !mon.is_null() && GetMonitorInfoW(mon, &mut mi) != 0 {
                let m = mi.rcMonitor;
                SetWindowPos(
                    hwnd,
                    HWND_TOPMOST,
                    m.left,
                    m.top,
                    m.right - m.left,
                    m.bottom - m.top,
                    SWP_SHOWWINDOW,
                );
            }
        } else {
            let z = if pinned { HWND_TOPMOST } else { HWND_NOTOPMOST };
            if let Some(rc) = SAVED_WINDOW_RECT.lock().unwrap().take() {
                SetWindowPos(
                    hwnd,
                    z,
                    rc.left,
                    rc.top,
                    rc.right - rc.left,
                    rc.bottom - rc.top,
                    SWP_SHOWWINDOW,
                );
            } else {
                SetWindowPos(hwnd, z, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW);
            }
            apply_round_region(hwnd_raw, radius_px);
        }
    }
}

/// 等比例调整窗口尺寸并同步刷新硬件圆角裁剪区。
pub fn resize_window_with_round_region(hwnd_raw: isize, w_px: i32, h_px: i32, radius_px: i32) {
    let hwnd = hwnd_raw as HWND;
    if hwnd.is_null() {
        return;
    }
    unsafe {
        SetWindowPos(
            hwnd,
            std::ptr::null_mut(),
            0,
            0,
            w_px,
            h_px,
            SWP_NOMOVE | SWP_NOZORDER | SWP_NOACTIVATE,
        );
    }
    apply_round_region(hwnd_raw, radius_px);
}

static APP_ICON_PNG: &[u8] = include_bytes!("../web/assets/app-icon.png");

/// 从内嵌高清 PNG 创建带透明通道的 Win32 HICON。
pub fn load_app_icon(size: i32) -> HICON {
    unsafe {
        CreateIconFromResourceEx(
            APP_ICON_PNG.as_ptr(),
            APP_ICON_PNG.len() as u32,
            1,
            0x0003_0000,
            size,
            size,
            LR_DEFAULTCOLOR,
        )
    }
}

/// 为窗口设置任务栏与 Alt+Tab 图标（ICON_BIG + ICON_SMALL）。
pub fn apply_window_icon(hwnd_raw: isize) {
    let hwnd = hwnd_raw as HWND;
    if hwnd.is_null() {
        return;
    }
    unsafe {
        let big = load_app_icon(48);
        let small = load_app_icon(16);
        if !big.is_null() {
            SendMessageW(hwnd, WM_SETICON, ICON_BIG as usize, big as isize);
        }
        if !small.is_null() {
            SendMessageW(hwnd, WM_SETICON, ICON_SMALL as usize, small as isize);
        }
    }
}
