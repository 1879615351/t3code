const { withAppBuildGradle } = require("expo/config-plugins");

const gtConfig = require("../gt.config.json");

const ANDROID_LOCALE_CONFIGS = [gtConfig.defaultLocale, ...gtConfig.locales].map((locale) => {
  const [language, region] = locale.split("-");
  return region ? `${language}-r${region}` : language;
});

const LOCALE_BLOCK_MARKER = "// t3code: android-release-locales";
const ABI_SPLIT_MARKER = "// t3code: android-abi-splits";

/**
 * Trims unused library locales from Android resources and enables opt-in per-ABI
 * APK splits (`-Pt3SplitApkByAbi=true`) for standalone sideload APKs without
 * affecting Play Store AAB builds.
 */
module.exports = function withAndroidReleaseOptimization(config) {
  return withAppBuildGradle(config, (nextConfig) => {
    let contents = nextConfig.modResults.contents;

    if (!contents.includes(LOCALE_BLOCK_MARKER)) {
      const localeList = ANDROID_LOCALE_CONFIGS.map((code) => `"${code}"`).join(", ");
      const localeSnippet = [
        `        ${LOCALE_BLOCK_MARKER}`,
        `        resourceConfigurations += [${localeList}]`,
      ].join("\n");
      const defaultConfigPattern = /(defaultConfig\s*\{)/;
      if (!defaultConfigPattern.test(contents)) {
        throw new Error(
          "withAndroidReleaseOptimization: could not locate defaultConfig in android/app/build.gradle",
        );
      }
      contents = contents.replace(defaultConfigPattern, `$1\n${localeSnippet}`);
    }

    if (!contents.includes(ABI_SPLIT_MARKER)) {
      const splitSnippet = [
        `    ${ABI_SPLIT_MARKER}`,
        `    if ((findProperty('t3SplitApkByAbi') ?: 'false').toBoolean()) {`,
        `        def splitAbis = (findProperty('reactNativeArchitectures') ?: 'arm64-v8a')`,
        `            .split(',')`,
        `            .collect { it.trim() }`,
        `            .findAll { !it.isEmpty() }`,
        `        splits {`,
        `            abi {`,
        `                enable true`,
        `                reset()`,
        `                include(*splitAbis)`,
        `                universalApk false`,
        `            }`,
        `        }`,
        `    }`,
      ].join("\n");
      const buildTypesPattern = /(\n    buildTypes\s*\{)/;
      if (!buildTypesPattern.test(contents)) {
        throw new Error(
          "withAndroidReleaseOptimization: could not locate buildTypes in android/app/build.gradle",
        );
      }
      contents = contents.replace(buildTypesPattern, `\n${splitSnippet}$1`);
    }

    nextConfig.modResults.contents = contents;
    return nextConfig;
  });
};
