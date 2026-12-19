/**
 * What counts as a native change, for EAS and for `bun run release`. This is the default
 * ("balanced") list plus `PackageJsonScriptsAll`: the scripts in package.json are release and
 * tooling helpers here, never build hooks, so editing them must not force a new build.
 *
 * @type {import('@expo/fingerprint').Config}
 */
module.exports = {
  sourceSkips: [
    'PackageJsonAndroidAndIosScriptsIfNotContainRun',
    'ExpoConfigVersions',
    'ExpoConfigRuntimeVersionIfString',
    'EasJson',
    'Easignore',
    'AutolinkingConfigPaths',
    'PackageJsonScriptsAll',
  ],
};
