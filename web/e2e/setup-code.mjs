// fake-instance.sh presets this code for disposable instances. For a manually
// started instance, set HB_SETUP_CODE to the code from its startup log.
export const setupCode = process.env.HB_SETUP_CODE || "hobnail-e2e-setup-code";
