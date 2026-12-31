const escHtml = (text) => {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
};
const sanitizeUrl = (url) => {
  const trimmed = url.trim();
  if (/^(javascript|data|vbscript):/i.test(trimmed)) {
    return "about:blank";
  }
  return trimmed;
};

const renderInlineMarkdown = (text) => {
  const stash = [];
  const protect = (value) => {
    stash.push(value);
    return `\uE000${stash.length - 1}\uE001`;
  };
  text = text.replace(/`([^`]+)`/g, (match, code) =>
    protect(`<code>${escHtml(code)}</code>`),
  );
  text = text.replace(/<u>([\s\S]*?)<\/u>/gi, (match, content) =>
    protect(`<u>${renderInlineMarkdown(content)}</u>`),
  );
  let html = escHtml(text);
  // Protect code spans, images and links from emphasis processing, so
  // underscores inside URLs / snake_case are never turned into <em>.
  html = html.replace(/!\[([^\]]*)\]\(([^)]+)\)/g, (match, alt, src) =>
    protect(`<img src="${sanitizeUrl(src)}" alt="${alt}" />`),
  );
  html = html.replace(
    /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g,
    (match, label, href) =>
      protect(
        `<a href="${sanitizeUrl(href)}" target="_blank" rel="noopener noreferrer">${label}</a>`,
      ),
  );
  html = html.replace(
    /(^|[\s(])(https?:\/\/[^\s<)]+)/g,
    (match, space, url) =>
      `${space}${protect(
        `<a href="${sanitizeUrl(url)}" target="_blank" rel="noopener noreferrer">${url}</a>`,
      )}`,
  );
  html = html.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
  // Underscore emphasis only at word boundaries (CommonMark rule):
  // _italic_ and __bold__ work, snake_case_name and a_b_c stay literal.
  html = html.replace(
    /(?<![A-Za-z0-9_])__(?=\S)(.+?)(?<=\S)__(?![A-Za-z0-9_])/g,
    "<strong>$1</strong>",
  );
  html = html.replace(/\*(.+?)\*/g, "<em>$1</em>");
  html = html.replace(
    /(?<![A-Za-z0-9_])_(?=\S)(.+?)(?<=\S)_(?![A-Za-z0-9_])/g,
    "<em>$1</em>",
  );
  html = html.replace(/~~(.+?)~~/g, "<del>$1</del>");
  return html.replace(/\uE000(\d+)\uE001/g, (match, i) => stash[Number(i)]);
};

const splitTableRow = (row) => {
  return row
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((cell) => cell.trim());
};

const renderTable = (headerRow, bodyRows) => {
  const headerHtml = headerRow
    .map((cell) => `<th>${renderInlineMarkdown(cell)}</th>`)
    .join("");

  const bodyHtml = bodyRows
    .map(
      (row) =>
        `<tr>${row.map((cell) => `<td>${renderInlineMarkdown(cell)}</td>`).join("")}</tr>`,
    )
    .join("");

  return `<table><thead><tr>${headerHtml}</tr></thead><tbody>${bodyHtml}</tbody></table>`;
};

const convMd = (text) => {
  const lines = text.split(/\r?\n/);
  const htmlLines = [];
  let codeBuffer = [];
  let listItems = [];
  let listType = null;
  let paragraphBuffer = [];
  let inCodeBlock = false;
  const listMarker = (line) => line.match(/^(\s*)([-*+]|\d+\.)\s+(.*)$/);

  const renderListBlock = (start) => {
    const first = listMarker(lines[start]);
    const baseIndent = first[1].length;
    const root = { indent: baseIndent, ordered: /^\d/.test(first[2]), items: [] };
    const stack = [root];
    let index = start;
    while (index < lines.length) {
      const match = listMarker(lines[index]);
      if (!match) break;
      const indent = match[1].length;
      if (indent < baseIndent) break;
      while (stack.length > 1 && indent < stack[stack.length - 1].indent) stack.pop();
      let level = stack[stack.length - 1];
      if (indent > level.indent) {
        const parentItem = level.items[level.items.length - 1];
        if (!parentItem) break;
        const child = { indent, ordered: /^\d/.test(match[2]), items: [] };
        parentItem.children ||= [];
        parentItem.children.push(child);
        stack.push(child);
        level = child;
      } else if (/^\d/.test(match[2]) !== level.ordered && level.items.length) {
        stack.pop();
        break;
      }
      const task = match[3].match(/^\[([ xX])\]\s+(.*)$/);
      level.items.push({ text: task ? task[2] : match[3], task: Boolean(task), checked: task ? task[1].toLowerCase() === "x" : false });
      index++;
    }
    const renderNode = (node) => {
      const tag = node.ordered ? "ol" : "ul";
      const items = node.items.map((item) => {
        const checkbox = item.task ? `<input type="checkbox" disabled${item.checked ? " checked" : ""}> ` : "";
        const children = (item.children || []).map(renderNode).join("");
        return `<li${item.task ? ' class="task-list-item"' : ""}>${checkbox}${renderInlineMarkdown(item.text)}${children}</li>`;
      }).join("");
      return `<${tag}>${items}</${tag}>`;
    };
    return { html: renderNode(root), nextIndex: index };
  };

  const flushParagraph = () => {
    if (paragraphBuffer.length) {
      htmlLines.push(
        `<p>${renderInlineMarkdown(paragraphBuffer.join(" "))}</p>`,
      );
      paragraphBuffer = [];
    }
  };

  const flushList = () => {
    if (!listItems.length) return;
    const tag = listType === "ordered" ? "ol" : "ul";
    htmlLines.push(
      `<${tag}>${listItems.map((item) => `<li>${renderInlineMarkdown(item)}</li>`).join("")}</${tag}>`,
    );
    listItems = [];
    listType = null;
  };

  const flushCodeBlock = () => {
    if (!codeBuffer.length) return;
    htmlLines.push(`<pre><code>${escHtml(codeBuffer.join("\n"))}</code></pre>`);
    codeBuffer = [];
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();

    if (trimmed.startsWith("```")) {
      flushParagraph();
      flushList();
      if (inCodeBlock) {
        flushCodeBlock();
        inCodeBlock = false;
      } else {
        inCodeBlock = true;
      }
      continue;
    }

    if (inCodeBlock) {
      codeBuffer.push(line);
      continue;
    }

    if (trimmed === "") {
      flushParagraph();
      flushList();
      continue;
    }

    if (/^(?:-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      flushParagraph();
      flushList();
      htmlLines.push("<hr>");
      continue;
    }

    if (line.startsWith(">")) {
      flushParagraph();
      flushList();
      const quoteLines = [];
      while (i < lines.length && lines[i].startsWith(">")) {
        quoteLines.push(lines[i].replace(/^>\s?/, ""));
        i++;
      }
      i--;
      htmlLines.push(
        `<blockquote>${convMd(quoteLines.join("\n"))}</blockquote>`,
      );
      continue;
    }

    const headingMatch = line.match(/^(#{1,6})\s+(.*)$/);
    if (headingMatch) {
      flushParagraph();
      flushList();
      const level = headingMatch[1].length;
      htmlLines.push(
        `<h${level}>${renderInlineMarkdown(headingMatch[2])}</h${level}>`,
      );
      continue;
    }

    if (listMarker(line)) {
      flushParagraph();
      flushList();
      const list = renderListBlock(i);
      htmlLines.push(list.html);
      i = list.nextIndex - 1;
      continue;
    }

    if (
      line.includes("|") &&
      i + 1 < lines.length &&
      /^\|?(?:\s*:?-{3,}:?\s*\|)+\s*$/.test(lines[i + 1].trim())
    ) {
      flushParagraph();
      flushList();
      const headerRow = splitTableRow(line);
      if (headerRow.length) {
        const rows = [];
        i += 1;
        while (
          i + 1 < lines.length &&
          lines[i + 1].includes("|") &&
          !/^\|?(?:\s*:?-{3,}:?\s*\|)+\s*$/.test(lines[i + 1].trim())
        ) {
          i++;
          rows.push(splitTableRow(lines[i]));
        }
        htmlLines.push(renderTable(headerRow, rows));
        continue;
      }
    }

    paragraphBuffer.push(line);
  }

  flushParagraph();
  flushList();
  if (inCodeBlock) flushCodeBlock();

  return htmlLines.join("");
};

const escapeXml = (text) =>
  text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");

const markdownRunsToDocx = (text, codeBlock) => {
  const tokens = codeBlock
    ? [text]
    : text.split(/(`[^`]+`|\*\*[^*]+\*\*|__[^_]+__|\*[^*]+\*|_[^_]+_)/g);

  return tokens
    .map((token) => {
      let value = token;
      const properties = [];
      if (codeBlock || /^`[^`]+`$/.test(token)) {
        value = codeBlock ? token : token.slice(1, -1);
        properties.push('<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas"/>');
      } else if (/^(\*\*|__).+\1$/.test(token)) {
        value = token.slice(2, -2);
        properties.push("<w:b/>");
      } else if (/^(\*|_).+\1$/.test(token)) {
        value = token.slice(1, -1);
        properties.push("<w:i/>");
      }

      const runProperties = properties.length
        ? `<w:rPr>${properties.join("")}</w:rPr>`
        : "";
      return `<w:r>${runProperties}<w:t xml:space="preserve">${escapeXml(value)}</w:t></w:r>`;
    })
    .join("");
};

const markdownToDocxDocumentXml = (markdown) => {
  const paragraphs = [];
  let inCodeBlock = false;

  markdown.split(/\r?\n/).forEach((line) => {
    if (line.trim().startsWith("```")) {
      inCodeBlock = !inCodeBlock;
      return;
    }

    if (!line && !inCodeBlock) {
      paragraphs.push("<w:p/>");
      return;
    }

    let paragraphProperties = "";
    let content = line;
    if (!inCodeBlock) {
      const heading = line.match(/^(#{1,6})\s+(.*)$/);
      if (heading) {
        const level = heading[1].length;
        const fontSize = 36 - level * 2;
        paragraphProperties = `<w:pPr><w:outlineLvl w:val="${level - 1}"/></w:pPr>`;
        content = `<w:r><w:rPr><w:b/><w:sz w:val="${fontSize}"/></w:rPr><w:t xml:space="preserve">${escapeXml(heading[2])}</w:t></w:r>`;
        paragraphs.push(`<w:p>${paragraphProperties}${content}</w:p>`);
        return;
      }

      content = content.replace(/^[-*+]\s+/, "• ").replace(/^>\s?/, "│ ");
    }

    paragraphs.push(
      `<w:p>${paragraphProperties}${markdownRunsToDocx(content, inCodeBlock)}</w:p>`,
    );
  });

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${paragraphs.join("")}<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr></w:body></w:document>`;
};

const createStoredZip = (files) => {
  const encoder = new TextEncoder();
  const crcTable = new Uint32Array(256);
  for (let i = 0; i < crcTable.length; i++) {
    let crc = i;
    for (let bit = 0; bit < 8; bit++) {
      crc = crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1;
    }
    crcTable[i] = crc >>> 0;
  }

  const crc32 = (bytes) => {
    let crc = 0xffffffff;
    bytes.forEach((byte) => {
      crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8);
    });
    return (crc ^ 0xffffffff) >>> 0;
  };
  const makeHeader = (size, signature) => {
    const bytes = new Uint8Array(size);
    new DataView(bytes.buffer).setUint32(0, signature, true);
    return bytes;
  };
  const write16 = (bytes, offset, value) =>
    new DataView(bytes.buffer).setUint16(offset, value, true);
  const write32 = (bytes, offset, value) =>
    new DataView(bytes.buffer).setUint32(offset, value, true);
  const joinBytes = (chunks) => {
    const result = new Uint8Array(
      chunks.reduce((length, chunk) => length + chunk.length, 0),
    );
    let offset = 0;
    chunks.forEach((chunk) => {
      result.set(chunk, offset);
      offset += chunk.length;
    });
    return result;
  };

  const localChunks = [];
  const centralChunks = [];
  let localOffset = 0;

  Object.entries(files).forEach(([name, content]) => {
    const filename = encoder.encode(name);
    const data = encoder.encode(content);
    const checksum = crc32(data);
    const localHeader = makeHeader(30, 0x04034b50);
    write16(localHeader, 4, 20);
    write16(localHeader, 6, 0x0800);
    write32(localHeader, 14, checksum);
    write32(localHeader, 18, data.length);
    write32(localHeader, 22, data.length);
    write16(localHeader, 26, filename.length);
    localChunks.push(localHeader, filename, data);

    const centralHeader = makeHeader(46, 0x02014b50);
    write16(centralHeader, 4, 20);
    write16(centralHeader, 6, 20);
    write16(centralHeader, 8, 0x0800);
    write32(centralHeader, 16, checksum);
    write32(centralHeader, 20, data.length);
    write32(centralHeader, 24, data.length);
    write16(centralHeader, 28, filename.length);
    write32(centralHeader, 42, localOffset);
    centralChunks.push(centralHeader, filename);
    localOffset += localHeader.length + filename.length + data.length;
  });

  const centralDirectory = joinBytes(centralChunks);
  const endRecord = makeHeader(22, 0x06054b50);
  write16(endRecord, 8, Object.keys(files).length);
  write16(endRecord, 10, Object.keys(files).length);
  write32(endRecord, 12, centralDirectory.length);
  write32(endRecord, 16, localOffset);

  return joinBytes([...localChunks, centralDirectory, endRecord]);
};

const createDocxBlob = (markdown) => {
  const files = {
    "[Content_Types].xml":
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
    "_rels/.rels":
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
    "word/document.xml": markdownToDocxDocumentXml(markdown),
  };

  return new Blob([createStoredZip(files)], {
    type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  });
};

const downloadFile = (content, filename, mimeType) => {
  const url = URL.createObjectURL(new Blob([content], { type: mimeType }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
};

// Word mode stores Quill HTML while Markdown mode stores Markdown source.
// Normalize rich text through Markdown so all three downloads share the same
// readable content and DOCX can retain headings, lists, and inline emphasis.
const htmlToMarkdown = (html) => {
  const parsed = new DOMParser().parseFromString(html, "text/html");
  const inline = (node) => {
    if (node.nodeType === Node.TEXT_NODE) return node.nodeValue.replace(/\u00a0/g, " ").replace(/[\uFEFF\u200B]/g, "");
    if (node.nodeType !== Node.ELEMENT_NODE) return "";
    const tag = node.tagName.toLowerCase();
    const content = Array.from(node.childNodes, inline).join("");
    if (tag === "br") return "\n";
    if (tag === "strong" || tag === "b") return `**${content}**`;
    if (tag === "em" || tag === "i") return `*${content}*`;
    // Markdown has no underline syntax, so keep the text and omit the HTML tag.
    if (tag === "u") return content;
    if (tag === "s" || tag === "del" || tag === "strike") return `~~${content}~~`;
    if (tag === "code") return `\`${content}\``;
    if (tag === "a") return node.getAttribute("href") ? `[${content}](${node.getAttribute("href")})` : content;
    if (tag === "img") return node.getAttribute("src") ? `![${node.getAttribute("alt") || ""}](${node.getAttribute("src")})` : "";
    return content;
  };
  const blocks = (node) => {
    const output = [];
    Array.from(node.childNodes).forEach((child) => {
      if (child.nodeType === Node.TEXT_NODE) {
        const text = child.nodeValue.replace(/\u00a0/g, " ").replace(/[\uFEFF\u200B]/g, "").trim();
        if (text) output.push(text);
        return;
      }
      if (child.nodeType !== Node.ELEMENT_NODE) return;
      const tag = child.tagName.toLowerCase();
      if (/^h[1-6]$/.test(tag)) output.push(`${"#".repeat(Number(tag[1]))} ${inline(child).trim()}`);
      else if (tag === "ul" || tag === "ol") {
        let number = 0;
        Array.from(child.children).filter((item) => item.tagName.toLowerCase() === "li").forEach((item) => {
          number += 1;
          output.push(`${tag === "ol" ? `${number}.` : "-"} ${inline(item).trim()}`);
        });
      } else if (tag === "blockquote") {
        output.push(blocks(child).join("\n").split("\n").map((line) => `> ${line}`).join("\n"));
      } else if (tag === "pre") {
        output.push(`\`\`\`\n${child.textContent.replace(/\n$/, "")}\n\`\`\``);
      } else if (tag === "p" || tag === "div") output.push(inline(child).trim());
      else output.push(blocks(child));
    });
    return output.flat().filter(Boolean);
  };
  return blocks(parsed.body).join("\n\n").replace(/\n{3,}/g, "\n\n").trim();
};

const markdownToPlainText = (markdown) => markdown
  .replace(/```[^\n]*\n([\s\S]*?)```/g, "$1")
  .replace(/!?\[([^\]]*)\]\([^)]+\)/g, "$1")
  .replace(/(^|\s)(#{1,6}|>|[-*+] |\d+\. )\s?/gm, "$1")
  .replace(/(?<![A-Za-z0-9_])__(?=\S)(.+?)(?<=\S)__(?![A-Za-z0-9_])/g, "$1")
  .replace(/(?<![A-Za-z0-9_])_(?=\S)(.+?)(?<=\S)_(?![A-Za-z0-9_])/g, "$1")
  .replace(/(`{1,3}|\*\*|~~|\*)/g, "")
  .replace(/^\s*\|?[-:| ]+\|?\s*$/gm, "")
  .replace(/\|/g, "  ")
  .trim();

const getExportMarkdown = (source, mode) => {
  const content = source.trim();
  if (mode === "word" || /^\s*<(?:p|div|h[1-6]|ul|ol|blockquote|pre)\b/i.test(content)) {
    return htmlToMarkdown(content);
  }
  return source;
};

const containsUnderlineFormatting = (source, mode) => {
  const content = source.trim();
  if (!content) return false;
  if (mode !== "word" && !/^\s*<(?:p|div|h[1-6]|ul|ol|blockquote|pre|u|span)\b/i.test(content)) {
    return false;
  }
  const parsed = new DOMParser().parseFromString(content, "text/html");
  return Boolean(parsed.body.querySelector("u, .ql-underline, [style*='text-decoration: underline'], [style*='text-decoration-line: underline']"));
};

const confirmMarkdownDownloadWithoutUnderline = () => {
  const dialog = document.getElementById("markdown-underline-dialog");
  const confirmButton = document.getElementById("confirm-markdown-download");
  const cancelButton = document.getElementById("cancel-markdown-download");
  if (!dialog || !confirmButton || !cancelButton || typeof dialog.showModal !== "function") {
    return Promise.resolve(window.confirm("Markdown does not support underline formatting. The text will be downloaded without underlining. Do you want to download anyway?"));
  }

  return new Promise((resolve) => {
    let settled = false;
    const onConfirm = () => finish(true);
    const onCancel = () => finish(false);
    const finish = (shouldDownload) => {
      if (settled) return;
      settled = true;
      confirmButton.removeEventListener("click", onConfirm);
      cancelButton.removeEventListener("click", onCancel);
      dialog.removeEventListener("cancel", onCancel);
      dialog.close();
      resolve(shouldDownload);
    };
    confirmButton.addEventListener("click", onConfirm);
    cancelButton.addEventListener("click", onCancel);
    dialog.addEventListener("cancel", onCancel);
    dialog.showModal();
    confirmButton.focus();
  });
};

const initializePage = () => {
  window.requestEditorExit = window.requestEditorExit || ((continueExit) => continueExit());
  const profileMenu = document.querySelector("[data-profile-menu]");
  const profileToggle = document.querySelector("[data-profile-toggle]");
  const profileDropdown = document.getElementById("profile-dropdown");

  if (profileMenu && profileToggle && profileDropdown) {
    const closeProfileMenu = () => {
      profileDropdown.hidden = true;
      profileToggle.setAttribute("aria-expanded", "false");
    };

    const loadSavedDocuments = async () => {
      const savedDocumentsList = document.getElementById(
        "saved-documents-list",
      );
      const savedDocumentsStatus = document.getElementById(
        "saved-documents-status",
      );
      if (!savedDocumentsList || !savedDocumentsStatus) return;

      savedDocumentsList.replaceChildren();
      savedDocumentsStatus.textContent = "Loading saved files...";

      try {
        const response = await fetch("/documents");
        const result = await response.json();
        if (!response.ok) {
          throw new Error(
            result.message ||
              `Could not load saved files (HTTP ${response.status}).`,
          );
        }
        if (!Array.isArray(result.documents)) {
          throw new Error("The server returned an invalid saved-files list.");
        }

        if (result.documents.length === 0) {
          savedDocumentsStatus.textContent = "No saved files yet.";
          return;
        }

        savedDocumentsStatus.textContent = "";
        result.documents.forEach((savedDocument) => {
          const item = document.createElement("li");
          const button = document.createElement("button");
          const updated = document.createElement("small");
          const updatedAt = new Date(savedDocument.updated_at);
          const formatRelativeTime = (date) => {
            const seconds = Math.max(0, Math.floor((Date.now() - date.getTime()) / 1000));
            if (seconds < 60) return "just now";

            const minutes = Math.floor(seconds / 60);
            if (minutes < 60) {
              return `${minutes} minute${minutes === 1 ? "" : "s"} ago`;
            }

            const hours = Math.floor(minutes / 60);
            if (hours < 24) {
              return `${hours} hour${hours === 1 ? "" : "s"} ago`;
            }

            const days = Math.floor(hours / 24);
            if (days < 30) {
              return `${days} day${days === 1 ? "" : "s"} ago`;
            }

            const months = Math.floor(days / 30);
            if (months < 12) {
              return `${months} month${months === 1 ? "" : "s"} ago`;
            }

            const years = Math.floor(months / 12);
            return `${years} year${years === 1 ? "" : "s"} ago`;
          };

          button.type = "button";
          button.className = "saved-document-button";
          button.setAttribute(
            "aria-current",
            String(
              document.getElementById("markdown-input").dataset.documentId ===
                String(savedDocument.id),
            ),
          );

          const title = document.createElement("span");
          title.className = "saved-document-title";
          title.textContent = savedDocument.title;
          updated.textContent = Number.isNaN(updatedAt.getTime())
            ? ""
            : `Updated ${formatRelativeTime(updatedAt)}`;
          button.append(title, updated);

          button.addEventListener("click", () => {
            window.requestEditorExit(() => window.location.assign(
              `/editor?document_id=${encodeURIComponent(savedDocument.id)}`,
            ));
          });

          item.appendChild(button);
          savedDocumentsList.appendChild(item);
        });
      } catch (error) {
        console.error("Could not load saved documents:", error);
        savedDocumentsStatus.textContent =
          error.message || "Could not load saved files.";
      }
    };

    profileToggle.addEventListener("click", () => {
      const isExpanded = profileToggle.getAttribute("aria-expanded") === "true";
      profileDropdown.hidden = isExpanded;
      profileToggle.setAttribute("aria-expanded", String(!isExpanded));
      if (!isExpanded) loadSavedDocuments();
    });

    document.addEventListener("click", (event) => {
      if (!profileMenu.contains(event.target)) closeProfileMenu();
    });

    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        closeProfileMenu();
        profileToggle.focus();
      }
    });
  }

  const accountDeleteForm = document.querySelector(
    "[data-account-delete-form]",
  );
  if (accountDeleteForm) {
    accountDeleteForm.addEventListener("submit", (event) => {
      if (
        !window.confirm(
          "Permanently delete your account? This cannot be undone.",
        )
      ) {
        event.preventDefault();
      }
    });
  }

  const mdWriting = document.getElementById("markdown-input");
  const mdReading = document.querySelector(".reading-interface");

  if (mdWriting && mdReading) {
    mdWriting.dataset.dirty = "false";

    // Older Word-mode saves can contain HTML while being opened in the
    // Markdown editor. Convert simple rich-text blocks to readable text so
    // users don't see literal tags such as <p>...</p> in the editor.
    if (mdWriting.dataset.editorMode === "markdown") {
      const markupPattern = /<\/?(?:p|div|br|strong|em|b|i|u|h[1-6]|ul|ol|li|blockquote)\b/i;
      let htmlSource = mdWriting.value;
      if (!markupPattern.test(htmlSource) && /&lt;\/?(?:p|div|br|strong|em|b|i|u|h[1-6]|ul|ol|li|blockquote)\b/i.test(htmlSource)) {
        htmlSource = new DOMParser().parseFromString(htmlSource, "text/html").body.textContent;
      }
      if (!markupPattern.test(htmlSource)) htmlSource = "";

      if (htmlSource) {
      const parsedHtml = new DOMParser().parseFromString(htmlSource, "text/html");
      const blockTags = "p,div,h1,h2,h3,h4,h5,h6,li,blockquote";
      parsedHtml.body.querySelectorAll(blockTags).forEach((block) => {
        block.appendChild(document.createTextNode("\n"));
      });
      parsedHtml.body.querySelectorAll("br").forEach((breakTag) => {
        breakTag.replaceWith(document.createTextNode("\n"));
      });
      const plainText = parsedHtml.body.textContent
        .replace(/\u00a0/g, " ")
        .replace(/[ \t]+\n/g, "\n")
        .replace(/\n{3,}/g, "\n\n")
        .trim();
      if (plainText && plainText !== mdWriting.value.trim()) {
        mdWriting.value = plainText;
        mdWriting.dataset.dirty = "true";
      }
      }
    }

    const getSyncScrollSetting = () => {
      try {
        const settings = JSON.parse(
          localStorage.getItem("qubrix-settings"),
        );
        return settings?.syncScroll !== false;
      } catch {
        return true;
      }
    };

    let syncingScroll = false;
    const syncScrollPosition = (source, target) => {
      if (!getSyncScrollSetting() || syncingScroll) return;

      const sourceRange = source.scrollHeight - source.clientHeight;
      const targetRange = target.scrollHeight - target.clientHeight;
      if (sourceRange <= 0 || targetRange <= 0) return;

      syncingScroll = true;
      target.scrollTop =
        (source.scrollTop / sourceRange) * targetRange;
      window.requestAnimationFrame(() => {
        syncingScroll = false;
      });
    };

    mdWriting.addEventListener("scroll", () => {
      syncScrollPosition(mdWriting, mdReading);
    });
    mdReading.addEventListener("scroll", () => {
      syncScrollPosition(mdReading, mdWriting);
    });

    const updatePreview = () => {
      mdReading.innerHTML = convMd(mdWriting.value);
    };

    mdWriting.addEventListener("input", () => {
      mdWriting.dataset.dirty = "true";
      const st=document.getElementById("save-status"); if(st) st.textContent="Unsaved";
      updatePreview();
    });
    updatePreview();

    const titleInput = document.getElementById("doc-title");
    const saveButton = document.getElementById("save-doc-btn");
    const saveStatus = document.getElementById("save-status");
    const downloadFormat = document.getElementById("download-format");
    const downloadButton = document.getElementById("download-doc-btn");
    let savedContentSnapshot = mdWriting.value;
    let savedTitleSnapshot = titleInput?.value.trim() || "Untitled";
    const hasUnsavedChanges = () =>
      mdWriting.value !== savedContentSnapshot ||
      (titleInput?.value.trim() || "Untitled") !== savedTitleSnapshot;
    let saveInProgress = false;

    if (titleInput) {
      titleInput.addEventListener("input", () => {
        mdWriting.dataset.dirty = "true";
        if(saveStatus) saveStatus.textContent="Unsaved";
      });
    }

    if (titleInput && saveButton && saveStatus) {
      const saveDocument = async () => {
        if (saveInProgress) return false;
        saveInProgress = true;
        saveButton.disabled = true;
        saveStatus.textContent = "Saving...";
        const savedTitle = titleInput.value.trim() || "Untitled";
        const savedContent = mdWriting.value;

        try {
          const response = await fetch("/documents", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              id: mdWriting.dataset.documentId
                ? Number(mdWriting.dataset.documentId)
                : null,
              updated_at: mdWriting.dataset.documentVersion || null,
              title: savedTitle,
              content: savedContent,
              editor_mode: mdWriting.dataset.editorMode || "markdown",
            }),
          });
          const result = await response.json();
          if (!response.ok) {
            if (response.status === 409) {
              mdWriting.dataset.syncConflict = "true";
              document.dispatchEvent(new Event("qubrix:sync-conflict"));
            }
            throw new Error(
              result.message || `Save failed (HTTP ${response.status}).`,
            );
          }

          mdWriting.dataset.documentId = String(result.id);
          mdWriting.dataset.documentVersion = result.updated_at;
          const url = new URL(window.location.href);
          url.searchParams.delete("new");
          url.searchParams.delete("mode");
          url.searchParams.set("document_id", String(result.id));
          window.history.replaceState(window.history.state, "", url);
          savedContentSnapshot = savedContent;
          savedTitleSnapshot = savedTitle;
          const contentChanged = mdWriting.value !== savedContent;
          const titleChanged = (titleInput.value.trim() || "Untitled") !== savedTitle;
          if (!titleChanged) titleInput.value = result.title;
          mdWriting.dataset.dirty = contentChanged || titleChanged ? "true" : "false";
          saveStatus.textContent = mdWriting.dataset.dirty==="true" ? "Unsaved" : "Saved";
          return mdWriting.dataset.dirty !== "true";
        } catch (error) {
          console.error("Could not save document:", error);
          saveStatus.textContent = error.message || "Could not save document.";
          return false;
        } finally {
          saveInProgress = false;
          saveButton.disabled = false;
        }
      };

      const discardDialog = document.getElementById("discard-changes-dialog");
      const saveChangesButton = document.getElementById("save-changes-btn");
      const discardChangesButton = document.getElementById("discard-changes-btn");
      let pendingExit = null;

      window.requestEditorExit = (continueExit) => {
        if (!hasUnsavedChanges()) {
          continueExit();
          return;
        }
        pendingExit = continueExit;
        if (discardDialog?.showModal) {
          if (!discardDialog.open) discardDialog.showModal();
        } else if (window.confirm("Discard Changes? Choose OK to discard your changes, or Cancel to stay and save them manually.")) {
          discardChangesButton?.click();
        }
      };

      saveChangesButton?.addEventListener("click", async () => {
        const saved = await saveDocument();
        if (saved && pendingExit) {
          const continueExit = pendingExit;
          pendingExit = null;
          discardDialog.close();
          continueExit();
        }
      });

      discardChangesButton?.addEventListener("click", () => {
        // Treat the current editor values as the accepted discard baseline so
        // the beforeunload guard does not see them as unsaved during navigation.
        savedContentSnapshot = mdWriting.value;
        savedTitleSnapshot = titleInput?.value.trim() || "Untitled";
        mdWriting.dataset.dirty = "false";
        const continueExit = pendingExit;
        pendingExit = null;
        discardDialog.close();
        continueExit?.();
      });

      discardDialog?.addEventListener("click", (event) => {
        if (event.target === discardDialog) discardDialog.close();
      });

      const dashboardLink = document.querySelector(".editor-home-link");
      dashboardLink?.addEventListener("click", (event) => {
        if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        window.requestEditorExit(() => window.location.assign(dashboardLink.href));
      }, true);

      document.addEventListener("click", (event) => {
        const link = event.target.closest("a[href]");
        if (!link || link === dashboardLink || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || link.target || link.hasAttribute("download")) return;
        const destination = new URL(link.href, window.location.href);
        if (destination.origin !== window.location.origin) return;
        event.preventDefault();
        window.requestEditorExit(() => window.location.assign(destination.href));
      }, true);

      document.addEventListener("submit", (event) => {
        const form = event.target;
        if (!(form instanceof HTMLFormElement) || !form.hasAttribute("action")) return;
        event.preventDefault();
        window.requestEditorExit(() => form.submit());
      }, true);

      window.addEventListener("beforeunload", (event) => {
        if (!hasUnsavedChanges()) return;
        event.preventDefault();
        event.returnValue = "";
      });

      window.history.pushState({ qubrixEditorGuard: true }, "", window.location.href);
      window.addEventListener("popstate", () => {
        if (!hasUnsavedChanges()) return;
        window.history.pushState({ qubrixEditorGuard: true }, "", window.location.href);
        window.requestEditorExit(() => window.history.back());
      });

      saveButton.addEventListener("click", saveDocument);

      window.qubrixApplyRemoteDocument = (remote, force = false) => {
        if (typeof remote?.content !== "string") return false;
        if (!force) {
          if (saveInProgress || remote.updated_at <= mdWriting.dataset.documentVersion) return false;
          if (hasUnsavedChanges()) {
            if (mdWriting.dataset.syncConflict !== "true") {
              mdWriting.dataset.syncConflict = "true";
              document.dispatchEvent(new Event("qubrix:sync-conflict"));
            }
            return false;
          }
        }
        mdWriting.value = remote.content;
        titleInput.value = remote.title;
        document.dispatchEvent(new CustomEvent("qubrix:remote-document", { detail: remote }));
        updatePreview();
        savedContentSnapshot = mdWriting.value;
        savedTitleSnapshot = titleInput.value.trim() || "Untitled";
        mdWriting.dataset.documentVersion = remote.updated_at;
        mdWriting.dataset.dirty = "false";
        mdWriting.dataset.syncConflict = "false";
        saveStatus.textContent = "Updated";
        return true;
      };
    }

    if (titleInput && downloadFormat && downloadButton) {
      downloadButton.addEventListener("click", async () => {
        const format = downloadFormat.value;
        const editorMode = mdWriting.dataset.editorMode || document.body.dataset.editorMode;
        if (format === "md" && containsUnderlineFormatting(mdWriting.value, editorMode)) {
          const shouldDownload = await confirmMarkdownDownloadWithoutUnderline();
          if (!shouldDownload) return;
        }
        const exportMarkdown = getExportMarkdown(
          mdWriting.value,
          editorMode,
        );
        const extension = format === "docx" ? "docx" : format;
        const title = (titleInput.value.trim() || "untitled")
          .replace(/[\\/:*?"<>|]/g, "-")
          .replace(/\.(md|txt|docx)$/i, "")
          .replace(/[. ]+$/g, "");
        const filename = `${title || "untitled"}.${extension}`;

        if (format === "docx") {
          downloadFile(
            createDocxBlob(exportMarkdown),
            filename,
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
          );
        } else {
          downloadFile(
            format === "txt" ? markdownToPlainText(exportMarkdown) : exportMarkdown,
            filename,
            format === "txt"
              ? "text/plain;charset=utf-8"
              : "text/markdown;charset=utf-8",
          );
        }
      });
    }
  }

  const loginForm = document.querySelector(".logIn form");
  if (loginForm) {
    loginForm.addEventListener("submit", async (event) => {
      event.preventDefault();

      const formData = new FormData(loginForm);
      const data = Object.fromEntries(formData.entries());

      const submitButton = loginForm.querySelector('button[type="submit"]');
      const originalButtonText = submitButton.textContent;
      submitButton.disabled = true;
      submitButton.textContent = "Logging in...";

      try {
        const response = await fetch(loginForm.action || "/login", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify(data),
        });

        const result = await response.json();

        if (response.ok) {
          window.location.href = result.redirectTo || "/dashboard";
        } else {
          alert(
            result.message || "Login failed. Please check your credentials.",
          );
        }
      } catch (error) {
        console.error("Error during login:", error);
        alert("A network error occurred. Please try again later.");
      } finally {
        if (submitButton) {
          submitButton.disabled = false;
          submitButton.textContent = originalButtonText;
        }
      }
    });
  }

  const signupForm = document.querySelector(".signUp form");
  if (signupForm) {
    signupForm.addEventListener("submit", async (event) => {
      event.preventDefault();

      const formData = new FormData(signupForm);
      const data = Object.fromEntries(formData.entries());

      const submitButton = signupForm.querySelector('button[type="submit"]');
      const originalButtonText = submitButton.textContent;
      submitButton.disabled = true;
      submitButton.textContent = "Registering...";

      try {
        const response = await fetch(signupForm.action || "/signup", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify(data),
        });

        let result;
        try {
          result = await response.json();
        } catch (error) {
          console.error("Signup returned an invalid response:", error);
          alert(
            `Sign up failed (HTTP ${response.status}). The server returned an unexpected response.`,
          );
          return;
        }

        if (response.ok) {
          alert("Registration successful! Redirecting to login...");
          window.location.href = result.redirectTo || "/login";
        } else {
          alert(result.message || "Signup failed. Please try again.");
        }
      } catch (error) {
        console.error("Error during signup:", error);
        alert("A network error occurred. Please try again later.");
      } finally {
        if (submitButton) {
          submitButton.disabled = false;
          submitButton.textContent = originalButtonText;
        }
      }
    });
  }
};

document.addEventListener("DOMContentLoaded", initializePage);
