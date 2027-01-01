// spec/console/index.md, "Story: Choose between running Bluebox myself and paying for hosting"
export const INSTALL_SCRIPT = "https://raw.githubusercontent.com/NubsCarson/bluebox/main/scripts/install.sh";
export const OWN_BLUEBOX = "~/.local/bin/bluebox";
export const INSTALL_LINE = `curl -fsSL ${INSTALL_SCRIPT} | sh`;
export const START_LINE = `${OWN_BLUEBOX} serve`;
export const CONSOLE_LINE = `${OWN_BLUEBOX} console`;
export const KEY_LINE = `${OWN_BLUEBOX} key add`;
