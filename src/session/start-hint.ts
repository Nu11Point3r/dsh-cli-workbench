/**
 * What to tell the user after a CLI fails to start. Most failures mean the CLI is not installed,
 * or not logged in, and the raw output already says which. The one worth a second sentence is
 * a copy that was installed incompletely — a skipped optional dependency, a missing module —
 * because "make sure it is installed" would hide that reinstalling it is the way out.
 * @module dsh-cli-workbench/session/start-hint
 */

const INSTALL_HINT = '请确认它已安装并完成登录。'
const REINSTALL_HINT = '它的安装不完整，请重新安装它（npm 全局安装的先卸载再装一次）。'

/**
 * Errors that mean files are missing from the install, not that the CLI itself refused.
 * Nothing is downloaded here, so these always come from the copy the user installed.
 */
const INCOMPLETE_INSTALL = /Missing optional dependency|Cannot find module|ERR_MODULE_NOT_FOUND/

/**
 * @param message - the startup error's text.
 * @returns the sentence to append to the startup failure.
 */
export function startHint(message: string): string {
  return INCOMPLETE_INSTALL.test(message) ? REINSTALL_HINT : INSTALL_HINT
}
