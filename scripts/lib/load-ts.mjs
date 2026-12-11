/**
 * Loads app TypeScript modules (src/**) from plain Node scripts.
 * Transpiles with the project's TypeScript and resolves relative imports.
 */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import ts from 'typescript';

export function createTsLoader(rootDir) {
  const cache = new Map();
  function load(relPath) {
    const fullPath = path.resolve(rootDir, relPath);
    if (cache.has(fullPath)) return cache.get(fullPath).exports;
    const source = fs.readFileSync(fullPath, 'utf8');
    const { outputText } = ts.transpileModule(source, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
    });
    const moduleObj = { exports: {} };
    cache.set(fullPath, moduleObj);
    const localRequire = (specifier) => {
      if (!specifier.startsWith('.')) return {};
      for (const ext of ['', '.ts', '.tsx', '.js', '.mjs']) {
        const candidate = path.resolve(path.dirname(fullPath), specifier + ext);
        if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
          return load(path.relative(rootDir, candidate));
        }
      }
      throw new Error(`Cannot resolve '${specifier}' from '${relPath}'`);
    };
    vm.runInNewContext(
      outputText,
      { exports: moduleObj.exports, module: moduleObj, require: localRequire, TextEncoder, Uint8Array, Uint32Array, DataView, console },
      { filename: fullPath }
    );
    return moduleObj.exports;
  }
  return load;
}
