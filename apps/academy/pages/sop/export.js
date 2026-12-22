window.SopExport = (() => {
  const width = 1122.52, height = 793.7; // A4 landscape in CSS pixels
  function printRegion(paper, layout, page) {
    const [t, r, b, l] = layout.inset;
    const content = document.createElement("div");
    content.style.width = layout.width + "px";
    content.style.height = page.height + page.repeat + "px";
    const ratio = Math.min(
      (width - l - r) / layout.width,
      (height - t - b) / (page.height + page.repeat),
    );
    const left = l + (width - l - r - layout.width * ratio) / 2,
      top = t + (height - t - b - (page.height + page.repeat) * ratio) / 2;
    function crop(start, size, offset) {
      const clip = document.createElement("div"),
        copy = paper.cloneNode(true);
      copy.removeAttribute("id");
      copy.className = "paper-copy";
      copy.inert = true;
      Object.assign(copy.style, {
        transform: "none",
        position: "absolute",
        top: -start + "px",
      });
      Object.assign(clip.style, {
        position: "absolute",
        overflow: "hidden",
        top: offset + "px",
        width: layout.width + "px",
        height: size + "px",
      });
      clip.append(copy);
      content.append(clip);
    }
    if (page.repeat) crop(0, page.repeat, 0);
    crop(page.top, page.height, page.repeat);
    return { content, left, top, ratio };
  }

  function printPage(paper, layout, page) {
    const { content, left, top, ratio } = printRegion(paper, layout, page);
    const sheet = document.createElement("div");
    sheet.className = "sheet";
    Object.assign(content.style, {
      position: "absolute",
      left: left + "px",
      top: top + "px",
      transformOrigin: "top left",
      transform: "scale(" + ratio + ")",
    });
    sheet.append(content);
    return sheet;
  }

  const assets = JSON.parse(document.getElementById("app-assets").textContent);
  function load(name, global) {
    if (window[global]) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = assets["../../../vendor/" + name + ".min.js"];
      script.onload = resolve;
      script.onerror = () => {
        script.remove();
        reject(Error("导出组件加载失败，请检查网络后重试"));
      };
      document.head.append(script);
    });
  }

  async function capture(node, type, resolution = 2) {
    node.inert = true;
    Object.assign(node.style, { position: "fixed", right: "100%", top: "0", margin: "0" });
    document.body.append(node);
    let canvas;
    try {
      await document.fonts.ready;
      // html2canvas ignores object-fit. Size each product photo to its cell.
      await Promise.all(Array.from(node.querySelectorAll("img"), async (img) => {
        await img.decode();
        const factor = Math.min(img.clientWidth / img.naturalWidth, img.clientHeight / img.naturalHeight);
        img.style.width = img.naturalWidth * factor + "px";
        img.style.height = img.naturalHeight * factor + "px";
        img.style.margin = "auto";
      }));
      const { width, height } = node.getBoundingClientRect();
      // Bound long sheets to a mobile-friendly canvas size.
      const scale = Math.min(resolution, 8192 / Math.max(width, height), Math.sqrt(12000000 / (width * height)));
      canvas = await html2canvas(node, {
        backgroundColor: "#fff",
        scale,
        logging: false,
        ignoreElements: (el) => el.matches("main, dialog, #sync-status"),
      });
      return await new Promise((resolve, reject) => {
        canvas.toBlob((blob) => blob ? resolve(blob) : reject(Error("生成图片失败，请重试")), type, .97);
      });
    } finally {
      node.remove();
      if (canvas) canvas.width = canvas.height = 0;
    }
  }

  async function generate(format, indices, names, getSheet, progress) {
    const pdf = format === "pdf";
    await Promise.all([
      load("html2canvas", "html2canvas"),
      pdf && load("pdf-lib", "PDFLib"),
    ]);
    const doc = pdf && await PDFLib.PDFDocument.create();
    const images = {};
    for (const [n, index] of indices.entries()) {
      progress(n + 1, indices.length);
      const { paper, layout } = getSheet(index);
      if (!pdf) {
        const blob = await capture(paper, "image/png");
        if (indices.length === 1) return blob;
        const name = names[index].replace(/[\\/:*?"<>|]/g, "_");
        images[(n + 1) + "-" + name + ".png"] = new Uint8Array(await blob.arrayBuffer());
        continue;
      }
      for (const [i, page] of layout.pages.entries()) {
        progress(n + 1, indices.length, i + 1, layout.pages.length);
        // Capture before scaling so CSS transforms cannot clip the print area.
        const { content, left, top, ratio } = printRegion(paper, layout, page);
        const blob = await capture(content, "image/jpeg", ratio * 2);
        const image = await doc.embedJpg(await blob.arrayBuffer());
        const pt = 72 / 96;
        const h = (page.height + page.repeat) * ratio;
        doc.addPage([width * pt, height * pt]).drawImage(image, {
          x: left * pt,
          y: (height - top - h) * pt,
          width: layout.width * ratio * pt,
          height: h * pt,
        });
        await image.embed();
      }
    }
    if (pdf) return new Blob([await doc.save()], { type: "application/pdf" });
    return new Blob([fflate.zipSync(images, { level: 0 })], { type: "application/zip" });
  }

  return { printPage, generate };
})();
