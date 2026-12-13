// Minimal Electron Forge config for the Phase 0 scaffold (CommonJS so it loads
// regardless of package.json "type": "module"). Full makers (dmg/msix/AppImage),
// code-signing, native-prebuild plugins and the OTA upgrade-key hook land in Phase 4-5.
module.exports = {
  packagerConfig: {
    name: 'Swarmnero',
    asar: true
  },
  makers: [],
  plugins: []
}
