/** Loads an optional local env file without overriding exported environment variables. */
export function loadBotEnvironment() {
  try {
    process.loadEnvFile('.env');
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error;
  }
}
