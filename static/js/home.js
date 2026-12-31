const panels = Array.from(
  document.querySelectorAll(".home-card > section[id]")
);

const cookieDialog = document.getElementById("cookie-consent");
if (cookieDialog) {
  const consentCookie = "qubrix_cookie_consent";
  const cookieChoice = (name) => cookieDialog.querySelector(`[name="${name}"]`);
  const storedConsent = document.cookie
    .split("; ")
    .find((cookie) => cookie.startsWith(`${consentCookie}=`));

  if (!storedConsent) {
    cookieDialog.showModal();
  } else {
    try {
      const saved = JSON.parse(decodeURIComponent(storedConsent.slice(consentCookie.length + 1)));
      ["measurement", "marketing", "experience"].forEach((name) => {
        cookieChoice(name).checked = saved[name] === true;
      });
    } catch {
      cookieDialog.showModal();
    }
  }

  const saveConsent = (choices) => {
    const value = encodeURIComponent(JSON.stringify({
      functionality: true,
      measurement: choices.measurement,
      marketing: choices.marketing,
      experience: choices.experience,
      savedAt: Date.now(),
    }));
    const secure = window.location.protocol === "https:" ? "; Secure" : "";
    document.cookie = `${consentCookie}=${value}; Path=/; Max-Age=15552000; SameSite=Lax${secure}`;
    cookieDialog.close();
  };

  document.getElementById("cookie-reject")?.addEventListener("click", () => {
    saveConsent({ measurement: false, marketing: false, experience: false });
  });
  document.getElementById("cookie-accept")?.addEventListener("click", () => {
    saveConsent({ measurement: true, marketing: true, experience: true });
  });
  document.getElementById("cookie-save")?.addEventListener("click", () => {
    saveConsent({
      measurement: cookieChoice("measurement").checked,
      marketing: cookieChoice("marketing").checked,
      experience: cookieChoice("experience").checked,
    });
  });
}

document.documentElement.classList.remove("section-swap-ready");
document.body.classList.remove("section-swap-ready");

panels.forEach((panel) => {
  panel.hidden = false;
  panel.removeAttribute("aria-hidden");
  panel.classList.remove("is-active", "is-exiting");
  panel.classList.add("is-visible");
});
//ss
const revealSections = document.querySelectorAll(
  ".home-card > .reveal-section"
);

if ("IntersectionObserver" in window) {
  const revealObserver = new IntersectionObserver(
    (entries, observer) => {
      entries.forEach((entry) => {
        if (!entry.isIntersecting) return;

        entry.target.classList.add("is-visible");
        observer.unobserve(entry.target);
      });
    },
    {
      threshold: 0.08,
      rootMargin: "0px 0px -5% 0px"
    }
  );

  revealSections.forEach((section) => revealObserver.observe(section));
} else {
  revealSections.forEach((section) =>
    section.classList.add("is-visible")
  );
}

const offer = document.querySelector(".scroll-offer");
const offerClose = document.querySelector(".offer-close");
let offerDismissed = false;
let scrollFrame = null;

const updateScrollState = () => {
  if (scrollFrame !== null) return;

  scrollFrame = window.requestAnimationFrame(() => {
    scrollFrame = null;

    const pageMarker = window.innerHeight * 0.5;
    let activeIndex = -1;

    panels.forEach((panel, index) => {
      const rect = panel.getBoundingClientRect();

      if (rect.top <= pageMarker && rect.bottom > pageMarker) {
        activeIndex = index;
      }
    });

    if (activeIndex >= 0) {
      const activePanel = panels[activeIndex];
      const nextHash = `#${activePanel.id}`;

      if (window.location.hash !== nextHash) {
        window.history.replaceState(
          window.history.state,
          "",
          nextHash
        );
      }

      if (offer) {
        offer.classList.toggle(
          "is-visible",
          !offerDismissed &&
            activeIndex > 0 &&
            activeIndex < panels.length - 1
        );
      }
    }
  });
};

window.addEventListener("scroll", updateScrollState, {
  passive: true
});

window.addEventListener("resize", updateScrollState);
updateScrollState();

offerClose?.addEventListener("click", () => {
  offerDismissed = true;
  offer.classList.remove("is-visible");
});

const formatButtons = Array.from(document.querySelectorAll(".format-strip button"));
let activeFormat = "markdown";

const setPreviewFormat = (format) => {
  activeFormat = format;
  const selected = formatButtons.find((button) => button.dataset.format === format);
  if (!selected || !devicePreviewImage) return;

  const image = format === "markdown"
    ? deviceButtons.find((button) => button.dataset.device === devicePreview?.dataset.device)?.dataset.image
    : selected.dataset[`image${devicePreview?.dataset.device[0].toUpperCase()}${devicePreview?.dataset.device.slice(1)}`];
  if (image) {
    devicePreviewImage.src = image;
    devicePreviewImage.alt = `Qubrix Notes ${format} ${devicePreview.dataset.device} preview`;
  }
};

formatButtons.forEach((button) => {
  button.addEventListener("click", () => {
    formatButtons.forEach((item) => {
      const active = item === button;
      item.classList.toggle("active", active);
      item.setAttribute("aria-pressed", String(active));
    });
    setPreviewFormat(button.dataset.format);
  });
});

const devicePreview = document.querySelector(".hero-visual");
const deviceSwitcher = document.querySelector(".device-rail");
const deviceButtons = Array.from(
  document.querySelectorAll(".device-option")
);
const devicePreviewImage = document.querySelector(
  ".website-preview-image"
);
const deviceOrder = ["phone", "laptop", "tablet"];
let currentDeviceIndex = 1;

if (devicePreview && deviceSwitcher) {
  deviceButtons.forEach((button) => {
    button.addEventListener("click", () => {
      const selectedIndex = deviceOrder.indexOf(
        button.dataset.device
      );

      if (
        selectedIndex === -1 ||
        selectedIndex === currentDeviceIndex
      ) {
        return;
      }

      const direction =
        (selectedIndex - currentDeviceIndex + 3) % 3 === 1
          ? 1
          : -1;

      currentDeviceIndex = selectedIndex;

      deviceSwitcher.classList.remove(
        "wheel-clockwise",
        "wheel-counterclockwise"
      );

      void deviceSwitcher.offsetWidth;

      deviceSwitcher.classList.add(
        direction === 1
          ? "wheel-clockwise"
          : "wheel-counterclockwise"
      );

      deviceButtons.forEach((item) => {
        const active = item === button;

        item.classList.toggle("active", active);
        item.setAttribute("aria-pressed", String(active));
      });

      devicePreview.dataset.device = button.dataset.device;
      if (devicePreviewImage) {
        const selectedFormat = formatButtons.find((item) => item.dataset.format === activeFormat);
        const image = activeFormat === "markdown"
          ? button.dataset.image
          : selectedFormat?.dataset[`image${button.dataset.device[0].toUpperCase()}${button.dataset.device.slice(1)}`];
        if (image) {
          devicePreviewImage.src = image;
          devicePreviewImage.alt = `Qubrix Notes ${activeFormat} ${button.dataset.device} preview`;
        }
      }
      devicePreview.classList.remove("device-morph");

      void devicePreview.offsetWidth;

      devicePreview.classList.add("device-morph");
    });
  });
}
