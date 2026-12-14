import { test as base } from '@playwright/test';
import { requireHardwareWebGl } from '../../../scripts/tests/hardware-webgl.js';

export const test = base.extend({
    page: async ({ page, browserName }, use, { project }) => {
        if (project.metadata.hardwareWebGl) await requireHardwareWebGl(page, browserName);
        await use(page);
    },
});
