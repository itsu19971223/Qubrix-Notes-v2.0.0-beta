const SETTINGS_KEY = "qubrix-settings";

const DEFAULT_SETTINGS = Object.freeze({
  theme: "system",
  fontFamily: "monospace",
  fontSize: 16,
  spellcheck: true,
  syncScroll: true,
});

const FONT_FAMILIES = Object.freeze({
  monospace:
    '"JetBrains Mono", "Fira Code", ui-monospace, SFMono-Regular, Menlo, monospace',
  sans:
    'Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
  serif: 'Georgia, "Times New Roman", serif',
});

const controls = Array.from(
  document.querySelectorAll("[data-setting]"),
);
const toast = document.getElementById("toast");
const exportButton = document.getElementById("export-btn");
const resetButton = document.getElementById("reset-btn");
let toastTimeout;

const readSettings = () => {
  try {
    const savedSettings = JSON.parse(localStorage.getItem(SETTINGS_KEY));
    if (!savedSettings || typeof savedSettings !== "object") {
      return { ...DEFAULT_SETTINGS };
    }

    return {
      ...DEFAULT_SETTINGS,
      ...savedSettings,
      fontSize: Math.min(
        28,
        Math.max(12, Number(savedSettings.fontSize) || 16),
      ),
    };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
};

let settings = readSettings();

const showToast = (message) => {
  if (!toast) return;

  toast.textContent = message;
  toast.classList.add("show");
  window.clearTimeout(toastTimeout);
  toastTimeout = window.setTimeout(() => {
    toast.classList.remove("show");
  }, 2200);
};

const applyAppearance = () => {
  window.qubrixTheme?.apply(settings.theme);
  document.body.style.fontFamily =
    FONT_FAMILIES[settings.fontFamily] || FONT_FAMILIES.monospace;
  document.body.style.fontSize = `${settings.fontSize}px`;
};

const updateControls = () => {
  controls.forEach((control) => {
    const key = control.dataset.setting;
    if (!(key in settings)) return;

    if (control.type === "checkbox") {
      control.checked = Boolean(settings[key]);
    } else {
      control.value = settings[key];
    }
  });
};

const saveSettings = () => {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    showToast("Settings saved");
  } catch {
    showToast("Settings could not be saved");
  }
};

const getControlValue = (control) => {
  if (control.type === "checkbox") return control.checked;
  if (control.type === "number") {
    const value = Number(control.value);
    return Math.min(
      Number(control.max) || 28,
      Math.max(Number(control.min) || 12, value || 16),
    );
  }
  return control.value;
};

controls.forEach((control) => {
  control.addEventListener("change", () => {
    const key = control.dataset.setting;
    settings[key] = getControlValue(control);
    control.value = settings[key];
    applyAppearance();
    saveSettings();
  });
});
//pla fix bugs line111 and under (resetting setting may faul when browser storage unavail)
resetButton?.addEventListener("click", () => {
  if (!window.confirm("Reset all settings to their defaults?")) return;
  settings = { ...DEFAULT_SETTINGS };
  localStorage.removeItem(SETTINGS_KEY);
  updateControls();
  applyAppearance();

  showToast("Settings reset");
});

exportButton?.addEventListener("click", async () => {
  exportButton.disabled = true;
  exportButton.textContent = "Preparing...";

  try {
    const response = await fetch("/documents");
    if (!response.ok) throw new Error("Could not load your notes.");

    const { documents = [] } = await response.json();
    const noteDetails = await Promise.all(
      documents.map(async (document) => {
        const documentResponse = await fetch(
          `/documents/${encodeURIComponent(document.id)}`,
        );
        if (!documentResponse.ok) {
          throw new Error(`Could not export "${document.title}".`);
        }
        return documentResponse.json();
      }),
    );

    const backup = {
      exportedAt: new Date().toISOString(),
      documents: noteDetails,
    };
    const blob = new Blob([JSON.stringify(backup, null, 2)], {
      type: "application/json",
    });
    const downloadUrl = URL.createObjectURL(blob);
    const link = document.createElement("a");

    link.href = downloadUrl;
    link.download = `qubrix-notes-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(downloadUrl);
    showToast("Backup downloaded");
  } catch (error) {
    showToast(error.message || "Backup could not be created");
  } finally {
    exportButton.disabled = false;
    exportButton.textContent = "Export Backup";
  }
});

updateControls();
applyAppearance();
