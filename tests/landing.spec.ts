import { expect, test } from "@playwright/test";

test("landing hero renders ASCII piggy canvas with cursor repel and demo dialog", async ({
    page,
}) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/");

    await expect(page.getByRole("heading", { name: "cents", level: 1 })).toBeVisible();
    const canvas = page.getByRole("img", { name: /ASCII art piggy bank/i });
    await expect(canvas).toBeVisible();

    const box = await canvas.boundingBox();
    expect(box).not.toBeNull();

    await page.waitForTimeout(200);
    const before = await canvas.evaluate((el) => (el as HTMLCanvasElement).toDataURL());

    await page.mouse.move(box!.x + box!.width * 0.62, box!.y + box!.height * 0.58);
    await page.waitForTimeout(300);

    const after = await canvas.evaluate((el) => (el as HTMLCanvasElement).toDataURL());
    expect(after).not.toBe(before);

    const demoBtn = page.getByRole("button", { name: /see demo/i });
    await demoBtn.click();
    await expect(page.getByRole("dialog", { name: "One garment. Every marketplace." })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(demoBtn).toBeFocused();

    await page.getByRole("button", { name: /get started/i }).click();
    await expect(page.getByLabel("Email address")).toBeFocused();
});
