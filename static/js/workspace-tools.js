document.addEventListener("DOMContentLoaded", () => {
  const source = document.getElementById("markdown-input");
  const mode = document.body.dataset.editorMode;
  const canEdit = !source || source.dataset.canEdit !== "false";
  const tasksRoot = document.querySelector(".task-workspace");

  if (tasksRoot) {
    let tasks = [];
    try {
      const saved = JSON.parse(source?.value || "[]");
      if (Array.isArray(saved)) {
        tasks = saved
          .filter((task) => task && typeof task.text === "string")
          .map((task) => ({ text: task.text, done: Boolean(task.done) }));
      }
    } catch {
      tasks = (source?.value || "").split("\n").filter(Boolean).map((text) => ({ text, done: false }));
    }
    const list = tasksRoot.querySelector(".task-items");
    const empty = tasksRoot.querySelector(".task-empty");
    const form = tasksRoot.querySelector(".task-add-form");
    const input = tasksRoot.querySelector(".task-new-input");
    const progress = tasksRoot.querySelector(".checklist-progress");
    const render = (syncSource = true) => {
      list.replaceChildren();
      tasks.map((task, index) => ({ task, index }))
        .sort((a, b) => Number(a.task.done) - Number(b.task.done))
        .forEach(({ task, index }) => {
        const item = document.createElement("li");
        const label = document.createElement("label");
        const checkbox = document.createElement("input");
        checkbox.type = "checkbox";
        checkbox.checked = Boolean(task.done);
        checkbox.disabled = !canEdit;
        checkbox.addEventListener("change", () => { tasks[index].done = checkbox.checked; render(); });
        const text = document.createElement("span");
        text.textContent = task.text;
        label.append(checkbox, text);
        const remove = document.createElement("button");
        remove.type = "button";
        remove.className = "task-remove";
        remove.hidden = !canEdit;
        remove.setAttribute("aria-label", `Remove ${task.text}`);
        remove.textContent = "×";
        remove.addEventListener("click", () => { tasks.splice(index, 1); render(); });
        item.append(label, remove); list.append(item);
      });
      empty.hidden = tasks.length > 0;
      if (form) form.hidden = !canEdit;
      if (progress) {
        const done = tasks.filter((task) => task.done).length;
        progress.querySelector(".checklist-progress-label").textContent = `${done} of ${tasks.length} complete`;
        progress.querySelector("i").style.width = `${tasks.length ? (done / tasks.length) * 100 : 0}%`;
      }
      if (syncSource && source) {
        source.value = JSON.stringify(tasks);
        source.dispatchEvent(new Event("input", { bubbles: true }));
      }
    };
    document.addEventListener("qubrix:remote-document", () => {
      if (!source) return;
      try {
        const remoteTasks = JSON.parse(source.value || "[]");
        if (Array.isArray(remoteTasks)) {
          tasks = remoteTasks
            .filter((task) => task && typeof task.text === "string")
            .map((task) => ({ text: task.text, done: Boolean(task.done) }));
          render(false);
        }
      } catch {
        // Keep the current task view if a remote payload isn't valid JSON.
      }
    });
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const text = input.value.trim();
      if (!text) return;
      tasks.push({ text, done: false }); input.value = ""; render(); input.focus();
    });
    render();
  }

  document.addEventListener("qubrix:access-revoked", () => {
    if (tasksRoot) {
      tasksRoot.querySelectorAll("input, button").forEach((control) => {
        control.disabled = true;
      });
    }
    if (mode === "word" && window.qubrixQuill) {
      window.qubrixQuill.enable(false);
      document.querySelectorAll("#quill-toolbar button, #quill-toolbar select").forEach((control) => {
        control.disabled = true;
      });
    }
  });

  if (mode === "word" && source && window.Quill) {
    const quill = new Quill("#quill-editor", { theme: "snow", modules: { toolbar: "#quill-toolbar" }, placeholder: "Write something worth remembering..." });
    window.qubrixQuill = quill;
    quill.enable(canEdit);
    if (!canEdit) {
      document.querySelectorAll("#quill-toolbar button, #quill-toolbar select").forEach((control) => { control.disabled = true; });
    }
    if (source.value.trim()) {
      try { quill.setContents(JSON.parse(source.value)); }
      catch { quill.root.innerHTML = source.value; }
    }
    let applyingRemoteDocument = false;
    quill.on("text-change", () => {
      if (applyingRemoteDocument) return;
      source.value = quill.root.innerHTML;
      source.dispatchEvent(new Event("input", { bubbles: true }));
    });
    document.addEventListener("qubrix:remote-document", (event) => {
      const remoteContent = event.detail?.content;
      if (typeof remoteContent !== "string") return;
      applyingRemoteDocument = true;
      try {
        quill.setContents(JSON.parse(remoteContent));
      } catch {
        quill.root.innerHTML = remoteContent;
      }
      applyingRemoteDocument = false;
    });
    document.querySelector(".document-workspace").classList.add("is-ready");
  }
});
