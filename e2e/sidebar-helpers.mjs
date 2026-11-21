// TEST-V10-028：侧栏改为覆盖式抽屉（只放设置）后，设置类控件（工作区存储等）需要先打开抽屉。
// 断言类操作（toHaveText / toHaveAccessibleName）不要求可见，因此只有「点击」需要这个助手。
export async function openSettingsDrawer(page) {
  const open = await page.locator("#sidebar").evaluate((element) => element.classList.contains("is-open"));
  if (!open) await page.locator("#navToggle").click();
}

// 关闭抽屉（Esc / 关闭按钮都行，这里用 Esc 顺便覆盖分层退出的入口）。
export async function closeSettingsDrawer(page) {
  const open = await page.locator("#sidebar").evaluate((element) => element.classList.contains("is-open"));
  if (open) await page.keyboard.press("Escape");
}

export async function setTheme(page, theme) {
  const drawerOpen = await page.locator("#sidebar").evaluate((element) => element.classList.contains("is-open"));
  if (theme === "system") {
    await openSettingsDrawer(page);
    await page.locator("#themeSystem").check();
    if (!drawerOpen) await closeSettingsDrawer(page);
    return;
  }
  const toggle = page.locator(drawerOpen ? "#themeToggle" : "#themeQuickToggle");
  if (await toggle.getAttribute("aria-checked") !== String(theme === "dark")) await toggle.click();
  else if (await page.locator("html").getAttribute("data-theme-preference") === "system") {
    await openSettingsDrawer(page);
    await page.locator("#themeSystem").uncheck();
    if (!drawerOpen) await closeSettingsDrawer(page);
  }
}
