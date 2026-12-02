import { cp, mkdir } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const destination = resolve(root, "dist/modules/reports/fonts/DejaVuSans.ttf");

await mkdir(dirname(destination), { recursive: true });
await cp(resolve(root, "src/modules/reports/fonts/DejaVuSans.ttf"), destination);
