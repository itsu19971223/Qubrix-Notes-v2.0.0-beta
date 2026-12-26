document.addEventListener("DOMContentLoaded", () => {
  const appShell = document.querySelector(".app-shell");
  const sidebar = document.getElementById("app-sidebar");
  const sidebarToggle = document.querySelector(".sidebar-toggle");
  const sidebarBackdrop = document.querySelector(".sidebar-backdrop");
  const mobileSidebar = window.matchMedia("(max-width: 1440px)");

  const setSidebarOpen = (isOpen) => {
    if (!appShell || !sidebar || !sidebarToggle) return;

    appShell.classList.toggle("sidebar-is-open", isOpen);
    sidebarToggle.setAttribute("aria-expanded", String(isOpen));
    sidebarToggle.setAttribute(
      "aria-label",
      isOpen ? "Close navigation" : "Open navigation",
    );

    if (mobileSidebar.matches) {
      sidebar.setAttribute("aria-hidden", String(!isOpen));
      sidebar.inert = !isOpen;
    } else {
      sidebar.removeAttribute("aria-hidden");
      sidebar.inert = false;
    }
  };

  if (appShell && sidebar && sidebarToggle) {
    sidebarToggle.addEventListener("click", () => {
      setSidebarOpen(
        sidebarToggle.getAttribute("aria-expanded") !== "true",
      );
    });

    sidebarBackdrop?.addEventListener("click", () => setSidebarOpen(false));
    sidebar.addEventListener("click", (event) => {
      if (event.target.closest("a")) setSidebarOpen(false);
    });

    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && appShell.classList.contains("sidebar-is-open")) {
        setSidebarOpen(false);
        sidebarToggle.focus();
      }
    });

    mobileSidebar.addEventListener("change", () => setSidebarOpen(false));
    setSidebarOpen(false);
  }

  const menuContainer = document.querySelector(".editor-menu");
  const triggerBtn = document.getElementById("editor-menu-trigger");
  const menuOptions = document.getElementById("editor-menu-options");
  const savedDocumentsList = document.getElementById(
    "sidebar-saved-documents-list",
  );
  const savedDocumentsStatus = document.getElementById(
    "sidebar-saved-documents-status",
  );
  let closeTimeout;

  if (menuContainer && triggerBtn && menuOptions) {
    const openMenu = () => {
      clearTimeout(closeTimeout);
      menuContainer.classList.add("is-open");
      menuOptions.classList.add("is-open");
      triggerBtn.setAttribute("aria-expanded", "true");
      menuOptions.setAttribute("aria-hidden", "false");
    };

    const closeMenu = () => {
      clearTimeout(closeTimeout);
      menuContainer.classList.remove("is-open");
      menuOptions.classList.remove("is-open");
      triggerBtn.setAttribute("aria-expanded", "false");
      menuOptions.setAttribute("aria-hidden", "true");
    };

    triggerBtn.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      if (triggerBtn.getAttribute("aria-expanded") === "true") {
        closeMenu();
      } else {
        openMenu();
      }
    });

    document.addEventListener("click", (event) => {
      if (!menuContainer.contains(event.target)) closeMenu();
    });

    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        closeMenu();
        triggerBtn.focus();
      }
    });

  }

  if (!savedDocumentsList || !savedDocumentsStatus) return;

  const markdownInput = document.getElementById("markdown-input");
  const currentDocumentId = markdownInput?.dataset.documentId || "";

  fetch("/documents")
    .then((response) => {
      if (!response.ok) throw new Error("Could not load saved documents.");
      return response.json();
    })
    .then((result) => {
      const documents = Array.isArray(result.documents)
        ? result.documents
        : [];
      savedDocumentsList.replaceChildren();

      if (!documents.length) {
        savedDocumentsStatus.textContent = "No saved documents";
        return;
      }

      savedDocumentsStatus.textContent =
        `${documents.length} ${documents.length === 1 ? "document" : "documents"}`;

      documents.forEach((savedDocument) => {
        const item = document.createElement("li");
        const link = document.createElement("a");
        link.className = "sidebar-saved-document";
        link.href = `/editor?document_id=${encodeURIComponent(savedDocument.id)}`;
        link.textContent = savedDocument.title || "Untitled";
        link.title = savedDocument.title || "Untitled";
        if (currentDocumentId === String(savedDocument.id)) {
          link.setAttribute("aria-current", "page");
        }
        item.appendChild(link);
        savedDocumentsList.appendChild(item);
      });
    })
    .catch((error) => {
      savedDocumentsStatus.textContent =
        error.message || "Could not load saved documents.";
    });
});
