import Constants from 'expo-constants';
import * as Updates from 'expo-updates';

/**
 * Version of the installed build. In a build this is the runtime version, which the `appVersion`
 * policy sets to the version the build was made with; the config value would be the version of
 * whichever update is running.
 */
export const appVersion =
  (Updates.isEnabled ? Updates.runtimeVersion : null) ??
  Constants.expoConfig?.version ??
  '';

/** When the running over-the-air update was published; null while the build runs its own code. */
export const updatePublishedAt =
  Updates.isEnabled && !Updates.isEmbeddedLaunch ? Updates.createdAt : null;
