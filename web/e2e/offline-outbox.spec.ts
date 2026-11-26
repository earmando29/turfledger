import { expect, test } from '@playwright/test';

test.describe('TurfLedger Offline Outbox & Idempotent Sync', () => {
  test('queues completion in IndexedDB when offline and auto-flushes once signal returns', async ({
    page,
    context,
  }) => {
    await page.goto('/');

    const demoBtn = page.getByRole('button', { name: /Explore Live Portfolio Demo|Probar demo/i });
    await demoBtn.click();
    await expect(page.getByText(/Elena Morales/i).first()).toBeVisible({ timeout: 10_000 });

    // Simulate losing cell signal in the field
    await context.setOffline(true);

    // Tap Complete on a scheduled house while offline
    const completeBtn = page.getByRole('button', { name: /^Complete$|^Completar$/i }).first();
    await expect(completeBtn).toBeVisible();
    await completeBtn.click();

    // Verify offline toast + Pending sync badge in header
    await expect(page.getByText(/Saved offline|Guardado sin conexión/i)).toBeVisible({
      timeout: 5_000,
    });
    await expect(page.getByText(/Pending sync \(1\)|Pendientes \(1\)/i)).toBeVisible();

    // Restore signal -> outbox should automatically flush and return to Synced
    await context.setOffline(false);
    await expect(page.getByText(/Synced|Sincronizado/i)).toBeVisible({ timeout: 10_000 });
  });
});
