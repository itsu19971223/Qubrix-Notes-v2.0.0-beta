document.addEventListener("DOMContentLoaded", () => {
  const source = document.getElementById("markdown-input");
  if (!source) return;

  const titleInput = document.getElementById("doc-title");
  const saveStatus = document.getElementById("save-status");
  const useLatestButton = document.getElementById("use-latest-update");
  const shareButton = document.getElementById("share-doc-btn");
  const dialog = document.getElementById("share-dialog");
  const form = document.getElementById("share-invite-form");
  const emailInput = document.getElementById("share-email");
  const permissionSelect = document.getElementById("share-permission");
  const collaboratorList = document.getElementById("collaborator-list");
  const feedback = document.getElementById("share-feedback");
  const closeButton = document.getElementById("close-share-dialog");
  const palette = ["#e85d75", "#7c6cf2", "#159d89", "#d28b18", "#2785d1", "#bb5bc2"];

  const documentId = () => source.dataset.documentId;
  const collaboratorsUrl = () => {
    const id = documentId();
    if (!id) throw new Error("Save the note before sharing it.");
    return `/documents/${encodeURIComponent(id)}/collaborators`;
  };
  let lastObservedVersion = source.dataset.documentVersion || "";
  const liveUrl = () => {
    const base = `/documents/${encodeURIComponent(documentId())}/live`;
    return lastObservedVersion ? `${base}?since=${encodeURIComponent(lastObservedVersion)}` : base;
  };
  const presenceUrl = () => `/documents/${encodeURIComponent(documentId())}/presence`;

  if (shareButton && dialog && form && collaboratorList && feedback) {
    const showShareMessage = (message) => { feedback.textContent = message; };
    const loadCollaborators = async () => {
      collaboratorList.replaceChildren();
      const response = await fetch(collaboratorsUrl());
      const result = await response.json();
      if (!response.ok) throw new Error(result.message || "Could not load collaborators.");

      if (!result.collaborators.length) {
        const empty = document.createElement("li");
        empty.textContent = "No collaborators yet.";
        collaboratorList.appendChild(empty);
        return;
      }

      result.collaborators.forEach((collaborator) => {
        const item = document.createElement("li");
        const details = document.createElement("span");
        const name = document.createElement("strong");
        const email = document.createElement("span");
        const role = document.createElement("small");
        const remove = document.createElement("button");
        name.textContent = collaborator.name;
        email.textContent = collaborator.email;
        role.textContent = collaborator.permission === "edit" ? "Can edit" : "Can view";
        remove.type = "button";
        remove.className = "collaborator-remove";
        remove.textContent = "Remove";
        remove.addEventListener("click", async () => {
          remove.disabled = true;
          try {
            const removeResponse = await fetch(`${collaboratorsUrl()}/${encodeURIComponent(collaborator.user_id)}`, { method: "DELETE" });
            const removeResult = await removeResponse.json();
            if (!removeResponse.ok) throw new Error(removeResult.message || "Could not remove collaborator.");
            showShareMessage("Access removed.");
            await loadCollaborators();
          } catch (error) {
            showShareMessage(error.message || "Could not remove collaborator.");
            remove.disabled = false;
          }
        });
        details.className = "collaborator-details";
        details.append(name, email, role);
        item.append(details, remove);
        collaboratorList.appendChild(item);
      });
    };

    shareButton.addEventListener("click", async () => {
      showShareMessage("");
      if (!documentId()) {
        if (saveStatus) saveStatus.textContent = "Save the note before sharing it.";
        return;
      }
      dialog.showModal();
      try {
        await loadCollaborators();
      } catch (error) {
        showShareMessage(error.message || "Could not load collaborators.");
      }
    });
    closeButton?.addEventListener("click", () => dialog.close());
    dialog.addEventListener("click", (event) => {
      if (event.target === dialog) dialog.close();
    });
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const submitButton = form.querySelector('button[type="submit"]');
      submitButton.disabled = true;
      showShareMessage("Sending invitation...");
      try {
        const response = await fetch(collaboratorsUrl(), {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email: emailInput.value.trim(), permission: permissionSelect.value }),
        });
        const result = await response.json();
        if (!response.ok) throw new Error(result.message || "Could not share this note.");
        emailInput.value = "";
        showShareMessage("Note shared successfully.");
        await loadCollaborators();
        window.clearTimeout(pollTimer);
        pollLiveDocument();
      } catch (error) {
        showShareMessage(error.message || "Could not share this note.");
      } finally {
        submitButton.disabled = false;
      }
    });
  }

  let liveEnabled = false;
  let liveConflict = false;
  let pollTimer = null;
  let presenceTimer = null;
  let presenceHeartbeat = null;
  let presencePending = false;
  let latestCursors = [];
  let localCursorPosition = { start: 0, end: 0 };
  let latestRemoteDocument = null;
  let remoteCursorOverlay = null;
  let remoteCursorHost = null;
  let remoteCursorTarget = null;

  const getCursorPosition = () => {
    const quill = window.qubrixQuill;
    if (quill) {
      const range = quill.getSelection();
      if (range) localCursorPosition = { start: range.index, end: range.index + range.length };
      return localCursorPosition;
    }
    if (document.activeElement === source) {
      localCursorPosition = { start: source.selectionStart || 0, end: source.selectionEnd || 0 };
    }
    return localCursorPosition;
  };

  const createCursorOverlay = () => {
    const quill = window.qubrixQuill;
    const target = quill ? quill.root : source;
    const host = quill ? quill.container : source.parentElement;
    if (!target || !host) return null;
    if (remoteCursorOverlay && (host !== remoteCursorHost || target !== remoteCursorTarget)) {
      remoteCursorOverlay.remove();
      remoteCursorOverlay = null;
    }
    if (!remoteCursorOverlay) {
      remoteCursorHost = host;
      remoteCursorTarget = target;
      host.classList.add("has-remote-cursors");
      remoteCursorOverlay = document.createElement("div");
      remoteCursorOverlay.className = "remote-cursor-overlay";
      remoteCursorOverlay.setAttribute("aria-hidden", "true");
      host.appendChild(remoteCursorOverlay);
    }
    return { target, host, overlay: remoteCursorOverlay };
  };

  const getCaretPoint = (target, text, position) => {
    const computed = window.getComputedStyle(target);
    const mirror = document.createElement("div");
    const marker = document.createElement("span");
    const lineHeight = Number.parseFloat(computed.lineHeight) || Number.parseFloat(computed.fontSize) * 1.7 || 20;
    Object.assign(mirror.style, {
      position: "fixed", left: "-10000px", top: "0", visibility: "hidden",
      width: `${target.clientWidth}px`, height: "auto", minHeight: "0", maxHeight: "none",
      boxSizing: computed.boxSizing, padding: computed.padding, border: computed.border,
      font: computed.font, lineHeight: computed.lineHeight, letterSpacing: computed.letterSpacing,
      wordSpacing: computed.wordSpacing, textIndent: computed.textIndent, tabSize: computed.tabSize,
      whiteSpace: "pre-wrap", overflowWrap: "break-word", wordBreak: "break-word",
    });
    mirror.textContent = text.slice(0, Math.max(0, Math.min(position, text.length)));
    Object.assign(marker.style, { display: "inline-block", width: "0", height: `${lineHeight}px`, verticalAlign: "text-bottom" });
    mirror.appendChild(marker);
    document.body.appendChild(mirror);
    const point = marker.getBoundingClientRect();
    const mirrorRect = mirror.getBoundingClientRect();
    mirror.remove();
    return { left: point.left - mirrorRect.left, top: point.top - mirrorRect.top, height: lineHeight };
  };

  const renderRemoteCursors = (cursors = latestCursors) => {
    const roster = document.getElementById("live-collaborators");
    if (roster) {
      roster.replaceChildren();
      cursors.forEach((cursor) => {
        const avatar = document.createElement("span");
        avatar.className = "live-collaborator-avatar";
        avatar.style.backgroundColor = cursor.color || palette[Number(cursor.user_id) % palette.length];
        avatar.title = cursor.name;
        avatar.textContent = (cursor.name || "?").trim().charAt(0).toLocaleUpperCase();
        avatar.dataset.noTranslate = "true";
        roster.appendChild(avatar);
      });
    }
    if (["todo", "list"].includes(source.dataset.editorMode)) return;
    const overlayState = createCursorOverlay();
    if (!overlayState) return;
    const { target, host, overlay } = overlayState;
    overlay.replaceChildren();
    const text = window.qubrixQuill ? target.innerText : source.value;
    const targetRect = target.getBoundingClientRect();
    const hostRect = host.getBoundingClientRect();

    cursors.forEach((cursor) => {
      const color = cursor.color || palette[Number(cursor.user_id) % palette.length];
      const point = getCaretPoint(target, text, cursor.end);
      const top = targetRect.top - hostRect.top + point.top - (target.scrollTop || 0);
      if (top + point.height < 0 || top > host.clientHeight) return;
      const caret = document.createElement("span");
      const label = document.createElement("span");
      caret.className = "remote-cursor";
      caret.style.setProperty("--remote-cursor-color", color);
      caret.style.left = `${targetRect.left - hostRect.left + point.left - (target.scrollLeft || 0)}px`;
      caret.style.top = `${top}px`;
      caret.style.height = `${point.height}px`;
      label.className = "remote-cursor-label";
      label.textContent = cursor.name;
      label.dataset.noTranslate = "true";
      caret.appendChild(label);
      overlay.appendChild(caret);
    });
  };

  const sendPresence = async () => {
    if (!liveEnabled || !documentId() || presencePending) return;
    presencePending = true;
    try {
      const position = getCursorPosition();
      await fetch(presenceUrl(), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(position),
      });
    } catch (error) {
      console.warn("Could not update collaboration cursor:", error);
    } finally {
      presencePending = false;
    }
  };

  const schedulePresence = () => {
    window.clearTimeout(presenceTimer);
    presenceTimer = window.setTimeout(sendPresence, 120);
  };

  const stopForRevokedAccess = () => {
    source.readOnly = true;
    if (titleInput) titleInput.readOnly = true;
    const saveButton = document.getElementById("save-doc-btn");
    if (saveButton) saveButton.hidden = true;
    if (saveStatus) saveStatus.textContent = "Shared access was removed.";
    document.dispatchEvent(new Event("qubrix:access-revoked"));
    liveEnabled = false;
    window.clearTimeout(pollTimer);
    window.clearTimeout(presenceTimer);
    if (presenceHeartbeat !== null) window.clearInterval(presenceHeartbeat);
    presenceHeartbeat = null;
    remoteCursorOverlay?.remove();
    document.getElementById("live-collaborators")?.replaceChildren();
  };

  const pollLiveDocument = async () => {
    if (!documentId()) return;
    try {
      const response = await fetch(liveUrl(), { cache: "no-store" });
      if ([401, 403, 404].includes(response.status)) {
        stopForRevokedAccess();
        return;
      }
      if (!response.ok) throw new Error(`Live sync failed (HTTP ${response.status}).`);
      const remoteDocument = await response.json();
      if (typeof remoteDocument.content !== "string" && latestRemoteDocument?.updated_at === remoteDocument.updated_at) {
        remoteDocument.content = latestRemoteDocument.content;
      }
      latestRemoteDocument = remoteDocument;
      lastObservedVersion = remoteDocument.updated_at || lastObservedVersion;
      if (liveConflict && useLatestButton && typeof remoteDocument.content === "string") {
        useLatestButton.hidden = false;
      }
      liveEnabled = remoteDocument.collaborators_count > 0;
      latestCursors = remoteDocument.cursors || [];

      const contentChanged = typeof remoteDocument.content === "string" && remoteDocument.content !== source.value;
      const titleChanged = titleInput && remoteDocument.title !== titleInput.value;
      const versionChanged = remoteDocument.updated_at !== source.dataset.documentVersion;
      if (versionChanged && (contentChanged || titleChanged)) {
        if (typeof window.qubrixApplyRemoteDocument === "function") {
          window.qubrixApplyRemoteDocument(remoteDocument);
        }
      } else if (versionChanged) {
        source.dataset.documentVersion = remoteDocument.updated_at;
      }

      renderRemoteCursors();
      if (liveEnabled && presenceHeartbeat === null) {
        sendPresence();
        presenceHeartbeat = window.setInterval(sendPresence, 4000);
      } else if (!liveEnabled && presenceHeartbeat !== null) {
        window.clearInterval(presenceHeartbeat);
        presenceHeartbeat = null;
      }
      window.clearTimeout(pollTimer);
      if (liveEnabled) pollTimer = window.setTimeout(pollLiveDocument, document.hidden ? 10000 : 700);
    } catch (error) {
      console.warn("Could not sync collaborators:", error);
      pollTimer = window.setTimeout(pollLiveDocument, 1800);
    }
  };

  source.addEventListener("input", schedulePresence);
  source.addEventListener("keyup", schedulePresence);
  source.addEventListener("mouseup", schedulePresence);
  source.addEventListener("scroll", () => renderRemoteCursors());
  document.addEventListener("qubrix:sync-conflict", () => {
    liveConflict = true;
    if (useLatestButton) {
      useLatestButton.hidden = !latestRemoteDocument || latestRemoteDocument.updated_at === source.dataset.documentVersion;
    }
    if (saveStatus) saveStatus.textContent = "Another collaborator saved first. Copy your changes before reloading this note.";
  });
  useLatestButton?.addEventListener("click", () => {
    const confirmation = window.qubrixTranslate?.("Replace your unsaved changes with the latest shared version?") || "Replace your unsaved changes with the latest shared version?";
    if (!latestRemoteDocument || !window.confirm(confirmation)) return;
    if (window.qubrixApplyRemoteDocument(latestRemoteDocument, true)) {
      liveConflict = false;
      source.dataset.syncConflict = "false";
      useLatestButton.hidden = true;
    }
  });
  document.addEventListener("selectionchange", () => {
    const quill = window.qubrixQuill;
    if (quill && quill.root.contains(document.activeElement)) schedulePresence();
    else if (document.activeElement === source) schedulePresence();
  });
  document.querySelector(".ql-editor")?.addEventListener("keyup", schedulePresence);
  document.querySelector(".ql-editor")?.addEventListener("mouseup", schedulePresence);
  document.querySelector(".task-workspace")?.addEventListener("input", schedulePresence);
  document.querySelector(".task-workspace")?.addEventListener("click", schedulePresence);
  document.querySelector(".ql-editor")?.addEventListener("scroll", () => renderRemoteCursors());
  window.addEventListener("resize", () => renderRemoteCursors());
  pollLiveDocument();
});
