use std::sync::OnceLock;
use std::thread;
use std::time::{Duration, Instant};
use windows_sys::Win32::Foundation::{LPARAM, LRESULT, WPARAM};
use windows_sys::Win32::System::LibraryLoader::GetModuleHandleW;
use windows_sys::Win32::UI::WindowsAndMessaging::{
    CallNextHookEx, GetMessageW, SetWindowsHookExW, KBDLLHOOKSTRUCT, MSG, WH_KEYBOARD_LL,
    WM_KEYDOWN, WM_KEYUP, WM_SYSKEYDOWN, WM_SYSKEYUP,
};

const VK_CONTROL: u32 = 0x11;
const VK_LCONTROL: u32 = 0xA2;
const VK_RCONTROL: u32 = 0xA3;
const VK_PROCESSKEY: u32 = 0xE5;
const VK_PACKET: u32 = 0xE7;

const DOUBLE_TAP_WINDOW: Duration = Duration::from_millis(450);

static CALLBACK: OnceLock<Box<dyn Fn() + Send + Sync>> = OnceLock::new();

struct TapState {
    ctrl_down: bool,
    other_key_pressed: bool,
    last_tap: Option<Instant>,
}

static mut STATE: TapState = TapState {
    ctrl_down: false,
    other_key_pressed: false,
    last_tap: None,
};

unsafe extern "system" fn hook_proc(code: i32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    if code >= 0 {
        let kb = &*(lparam as *const KBDLLHOOKSTRUCT);
        // 忽略输入法合成键，防止中文输入法清空双击 Ctrl 状态
        if kb.vkCode == VK_PROCESSKEY || kb.vkCode == VK_PACKET {
            return CallNextHookEx(std::ptr::null_mut(), code, wparam, lparam);
        }
        let msg = wparam as u32;
        let is_ctrl =
            kb.vkCode == VK_LCONTROL || kb.vkCode == VK_RCONTROL || kb.vkCode == VK_CONTROL;
        let is_down = msg == WM_KEYDOWN || msg == WM_SYSKEYDOWN;
        let is_up = msg == WM_KEYUP || msg == WM_SYSKEYUP;

        if is_ctrl {
            if is_down {
                if !STATE.ctrl_down {
                    STATE.ctrl_down = true;
                    STATE.other_key_pressed = false;
                }
            } else if is_up && STATE.ctrl_down {
                STATE.ctrl_down = false;
                // 仅纯 Ctrl 轻击计入双击，避免 Ctrl+C/V/Space 等组合键误触
                if !STATE.other_key_pressed {
                    let now = Instant::now();
                    if let Some(prev) = STATE.last_tap {
                        if now.duration_since(prev) <= DOUBLE_TAP_WINDOW {
                            STATE.last_tap = None;
                            if let Some(cb) = CALLBACK.get() {
                                cb();
                            }
                        } else {
                            STATE.last_tap = Some(now);
                        }
                    } else {
                        STATE.last_tap = Some(now);
                    }
                } else {
                    STATE.last_tap = None;
                }
            }
        } else if is_down {
            if STATE.ctrl_down {
                STATE.other_key_pressed = true;
            }
            STATE.last_tap = None;
        }
    }
    CallNextHookEx(std::ptr::null_mut(), code, wparam, lparam)
}

/// 启动独立的低级键盘钩子线程，监听快速连按两下 Ctrl（左/右均可）。
pub fn start_double_ctrl_listener<F>(on_trigger: F)
where
    F: Fn() + Send + Sync + 'static,
{
    let _ = CALLBACK.set(Box::new(on_trigger));
    thread::spawn(|| unsafe {
        let hmod = GetModuleHandleW(std::ptr::null());
        let hook = SetWindowsHookExW(WH_KEYBOARD_LL, Some(hook_proc), hmod, 0);
        if hook.is_null() {
            return;
        }
        let mut msg: MSG = std::mem::zeroed();
        while GetMessageW(&mut msg, std::ptr::null_mut(), 0, 0) > 0 {}
    });
}
