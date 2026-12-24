const { getDefaultConfig } = require('expo/metro-config');

// Development only (PAN-68): tell the app which checkout its JavaScript is being
// bundled from, so a development build can log it. Several worktrees can each
// run a Metro server, and a simulator build loads whichever one answers on its
// port. Never set for a release bundle, so no folder path ships in the app.
if (process.env.NODE_ENV !== 'production') {
  process.env.EXPO_PUBLIC_DEV_PROJECT_ROOT = __dirname;
}

const config = getDefaultConfig(__dirname);

// Add SVG transformer
config.transformer = {
  ...config.transformer,
  babelTransformerPath: require.resolve('react-native-svg-transformer'),
};

// Add SVG to asset extensions and remove from source extensions
config.resolver = {
  ...config.resolver,
  assetExts: config.resolver.assetExts.filter((ext) => ext !== 'svg'),
  sourceExts: [...config.resolver.sourceExts, 'svg'],
};

module.exports = config;
