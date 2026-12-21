import { fileURLToPath } from 'node:url';

// The starter uses a file dependency on the package three directories up.
const root = fileURLToPath(new URL('../../../', import.meta.url));

/** @type {import('next').NextConfig} */
export default { turbopack: { root }, outputFileTracingRoot: root };
