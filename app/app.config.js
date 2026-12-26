// Adds what app.json cannot express: local signing details that are not
// committed.
// Put APPLE_TEAM_ID=XXXXXXXXXX into .env.local to build for an iPhone.
module.exports = ({ config }) => ({
  ...config,
  ios: {
    ...config.ios,
    ...(process.env.APPLE_TEAM_ID ? { appleTeamId: process.env.APPLE_TEAM_ID } : {}),
  },
  // The reminder is a local notification. Without this option the build would
  // need a provisioning profile with the Push Notifications capability.
  plugins: [
    ...(config.plugins ?? []),
    ['expo-notifications', { enableRemoteNotifications: false }],
  ],
});
