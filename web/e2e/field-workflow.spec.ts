import { expect, test } from '@playwright/test';

test.describe('TurfLedger Mobile Field Workflow (Demo Sandbox)', () => {
  test('demo login -> route complete & paid -> ledger breakdown -> void -> audit trail -> gallery', async ({
    page,
  }) => {
    await page.goto('/');

    // 1. Enter live portfolio demo sandbox in 1 tap
    const demoBtn = page.getByRole('button', { name: /Explore Live Portfolio Demo|Probar demo/i });
    await expect(demoBtn).toBeVisible();
    await demoBtn.click();

    // 2. Verify Today's Route loads with grouped stop cards & dog warnings
    await expect(page.getByText(/Elena Morales/i).first()).toBeVisible({ timeout: 10_000 });
    await expect(page.getByText(/DOG WARNING|ADVERTENCIA DE PERRO/i).first()).toBeVisible();

    // 3. Mark first scheduled stop Paid (which also completes it!)
    const paidButtons = page.getByRole('button', { name: /^Paid$|^Pagado$/i });
    const firstPaid = paidButtons.first();
    await expect(firstPaid).toBeVisible();
    await firstPaid.click();

    // Confirm Quick Pay modal
    const savePayBtn = page.getByRole('button', { name: /Save Payment|Guardar pago/i });
    await expect(savePayBtn).toBeVisible();
    await savePayBtn.click();

    // Paid badge & 1-tap Open in Ledger link appear
    await expect(page.getByRole('button', { name: /Open in Ledger|Abrir en Cobros/i }).first()).toBeVisible({
      timeout: 8_000,
    });

    // 4. Jump straight to client's Ledger via the 1-tap link
    await page.getByRole('button', { name: /Open in Ledger|Abrir en Cobros/i }).first().click();
    await expect(page.getByText(/Payments|Pagos/i).first()).toBeVisible();

    // Verify covered job breakdown is visible and Void the payment
    const voidBtn = page.getByRole('button', { name: /^Void$|^Anular$/i }).first();
    await expect(voidBtn).toBeVisible();
    await voidBtn.click();

    await page.getByPlaceholder(/Mistaken entry|Error de monto/i).fill('Playwright E2E test void');
    await page.getByRole('button', { name: /Void Payment|Anular pago/i }).click();

    await expect(page.getByText(/Voided|Anulado/i).first()).toBeVisible({ timeout: 8_000 });

    // 5. Open Gallery tab and verify it renders cleanly
    await page.getByRole('button', { name: /Gallery|Fotos/i }).click();
    await expect(page.getByText(/Photo Gallery|Galería de fotos/i)).toBeVisible();

    // 6. Open Security panel and confirm immutable Audit Trail captured the actions
    await page.getByTitle(/Security|Seguridad/i).click();
    await expect(page.getByText(/payment\.voided/i).first()).toBeVisible({ timeout: 8_000 });
  });
});
