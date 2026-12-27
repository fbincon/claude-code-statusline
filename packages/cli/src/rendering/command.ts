// The packer folds this entry's imports into one ESM file for short-lived
// render commands. Development and installed commands use the same renderer.
export { render } from './main.js';

/** Only a bound renderer reuses decoded configuration and local evidence.
 * Short-lived commands don't initialize the extra collectors. */
export async function createRenderCache() {
    const [{ RegistryReadCache }, { createRenderSourceCache }] = await Promise.all([
        import('../runtime/registry.js'), import('../sources/rendering.js'),
    ]);
    return { configurationCache: {}, registryCache: new RegistryReadCache(), sourceCache: createRenderSourceCache() };
}
