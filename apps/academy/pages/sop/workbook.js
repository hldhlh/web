// This workbook uses A:G. Keep untouched OOXML parts, including WPS print metadata.
window.SopBook = (() => {
  const rel =
    "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  const xml = (s) => new DOMParser().parseFromString(s, "application/xml");
  const serialize = (d) => new XMLSerializer().serializeToString(d);
  const list = (d, q) => Array.from(d.querySelectorAll(q));
  const attr = (n, k) => n?.getAttribute(k);
  const at = (ref) => [ref.charCodeAt(0) - 65, Number(ref.slice(1)) - 1];
  const addr = (x, y) => String.fromCharCode(x + 65) + (y + 1);
  const bytes = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  const sum = (a, start, end) => a.slice(start, end).reduce((n, v) => n + v, 0);
  const part = (parent, name, attrs) => {
    const el = parent.ownerDocument.createElementNS(parent.namespaceURI, name);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
    parent.append(el);
    return el;
  };
  function styles(read) {
    const d = read("xl/styles.xml"),
      theme = list(read("xl/theme/theme1.xml"), "clrScheme > *").map(
        (n) =>
          attr(n.firstElementChild, "lastClr") ||
          attr(n.firstElementChild, "val"),
      );
    [theme[0], theme[1], theme[2], theme[3]] = [
      theme[1],
      theme[0],
      theme[3],
      theme[2],
    ];
    function color(n, fallback) {
      const hex = attr(n, "rgb")?.slice(-6) || theme[attr(n, "theme")];
      if (!hex) return fallback;
      const t = Number(attr(n, "tint") || 0);
      return (
        "rgb(" +
        hex
          .match(/../g)
          .map((h) =>
            Math.round(
              parseInt(h, 16) * (1 - Math.abs(t)) + 255 * Math.max(t, 0),
            ),
          )
          .join(",") +
        ")"
      );
    }
    const fonts = list(d, "fonts > font"),
      fills = list(d, "fills > fill"),
      borders = list(d, "borders > border");
    return list(d, "cellXfs > xf").map((x) => {
      const font = fonts[attr(x, "fontId") || 0],
        fill = fills[attr(x, "fillId") || 0],
        border = borders[attr(x, "borderId") || 0],
        align = x.querySelector("alignment");
      const css = {
        fontFamily:
          '"' +
          (attr(font.querySelector("name"), "val") || "宋体").replace(
            " Regular",
            "",
          ) +
          '", "PingFang SC", sans-serif',
        fontSize: (attr(font.querySelector("sz"), "val") || 11) + "pt",
        fontWeight: font.querySelector("b") ? "bold" : "normal",
        fontStyle: font.querySelector("i") ? "italic" : "normal",
        textDecoration: font.querySelector("u") ? "underline" : "none",
        color: color(font.querySelector("color"), "black"),
        background: color(fill.querySelector("fgColor"), "white"),
        textAlign: attr(align, "horizontal") || "left",
        justifyContent:
          { center: "center", top: "start" }[attr(align, "vertical")] || "end",
        whiteSpace: "pre-wrap",
      };
      const edges = {};
      for (const side of ["left", "top", "right", "bottom"]) {
        const b = border.querySelector(side),
          style = attr(b, "style");
        if (style)
          edges[side] = {
            strong: /medium|thick|double/i.test(style),
            color: color(b.querySelector("color"), ""),
          };
      }
      return { css, edges };
    });
  }
  // Resolve shared borders in worksheet coordinates, including partial sides
  // where several small cells meet one merged cell.
  function gridLines(cells, borders, widths, heights) {
    const offsets = (sizes) => {
      const points = [0];
      for (const size of sizes) points.push(points.at(-1) + size);
      return points;
    };
    const xs = offsets(widths), ys = offsets(heights);
    const lines = new Map();
    function add(vertical, x, y, edge, group) {
      if (!edge) return;
      const outer = vertical ? x === 0 || x === widths.length : y === 0 || y === heights.length;
      const weight = outer ? 2 : group || edge.strong ? 1 : 0;
      const key = (vertical ? "v" : "h") + x + "," + y;
      if (lines.get(key)?.weight >= weight) return;
      const color = edge.color === "rgb(0,0,0)" ? "" : edge.color;
      const d = vertical
        ? `M${xs[x]} ${ys[y]}V${ys[y + 1]}`
        : `M${xs[x]} ${ys[y]}H${xs[x + 1]}`;
      lines.set(key, { weight, color, d });
    }
    for (const { ref, x, y, u, v } of cells) {
      const own = borders.get(ref);
      const group = x !== u || y !== v;
      // Excel may store the far borders on covered cells instead of the anchor.
      for (let col = x; col <= u; col++) {
        add(false, col, y, borders.get(addr(col, y))?.top || own.top, group);
        add(false, col, v + 1, borders.get(addr(col, v))?.bottom || own.bottom, group);
      }
      for (let row = y; row <= v; row++) {
        add(true, x, row, borders.get(addr(x, row))?.left || own.left, group);
        add(true, u + 1, row, borders.get(addr(u, row))?.right || own.right, group);
      }
    }
    return Array.from(lines.values());
  }
  function layoutFromPreview(snapshot) {
    const { widths, ranges, inset, index } = snapshot;
    const cells = snapshot.cells.map((cell) => ({ ...cell }));
    const heights = [...snapshot.heights];
    const borders = new Map(snapshot.borders);
    const pages = () => (ranges.length ? ranges : [[0, heights.length]]).map(
      ([start, end]) => ({
        top: sum(heights, 0, start),
        height: sum(heights, start, end),
        repeat: index === 2 && start ? sum(heights, 0, 2) : 0,
      }),
    );
    return {
      cells,
      lines: gridLines(cells, borders, widths, heights),
      width: sum(widths, 0),
      height: sum(heights, 0),
      pages: pages(),
      inset,
      toJSON: () => snapshot,
      fitRows(required) {
        let changed = false;
        for (const { y, v, ref } of cells) {
          if (!required.has(ref)) continue;
          const extra = required.get(ref) - sum(heights, y, v + 1);
          if (extra <= 0) continue;
          heights[v] += extra;
          changed = true;
        }
        if (!changed) return;
        for (const cell of cells) {
          cell.top = sum(heights, 0, cell.y);
          cell.height = sum(heights, cell.y, cell.v + 1);
        }
        this.height = sum(heights, 0);
        this.pages = pages();
        this.lines = gridLines(cells, borders, widths, heights);
      },
    };
  }
  function open(file) {
    const original = bytes(file),
      parts = fflate.unzipSync(original);
    const read = (p) => xml(fflate.strFromU8(parts[p]));
    const bookPath = "xl/workbook.xml",
      relPath = "xl/_rels/workbook.xml.rels",
      typesPath = "[Content_Types].xml";
    const names = list(read(bookPath), "sheet").map((n) => attr(n, "name")),
      formats = styles(read),
      strings = list(read("xl/sharedStrings.xml"), "si").map(
        (n) => n.textContent,
      );
    const path = (i) => "xl/worksheets/sheet" + (i + 1) + ".xml";
    function layout(i) {
      const doc = read(path(i)),
        widths = [],
        heights = [],
        covered = new Set(),
        merges = {},
        links = {};
      for (const col of list(doc, "col"))
        for (
          let x = +attr(col, "min") - 1;
          x < Math.min(+attr(col, "max"), 7);
          x++
        )
          widths[x] = Math.round(+attr(col, "width") * 7);
      const [lastX, lastY] = at(
        attr(doc.querySelector("dimension"), "ref").split(":").pop(),
      );
      for (let x = 0; x <= lastX; x++) widths[x] ??= 64;
      for (let y = 0; y <= lastY; y++)
        heights.push(
          (+(
            attr(doc.querySelector("sheetFormatPr"), "defaultRowHeight") || 15
          ) *
            4) /
            3,
        );
      for (const r of list(doc, "row[ht]"))
        heights[+attr(r, "r") - 1] = (+attr(r, "ht") * 4) / 3;
      for (const m of list(doc, "mergeCell")) {
        const [start, end] = attr(m, "ref").split(":"),
          [x, y] = at(start),
          [u, v] = at(end);
        merges[start] = [u, v];
        for (let a = x; a <= u; a++)
          for (let b = y; b <= v; b++)
            if (addr(a, b) !== start) covered.add(addr(a, b));
      }
      for (const h of list(doc, "hyperlink"))
        links[attr(h, "ref")] = attr(h, "location");
      const cells = [], borders = new Map();
      for (const c of list(doc, "c")) {
        const ref = attr(c, "r");
        const { css, edges } = formats[attr(c, "s") || 0];
        borders.set(ref, edges);
        if (covered.has(ref)) continue;
        const [x, y] = at(ref),
          [u, v] = merges[ref] || [x, y],
          raw = c.querySelector("v")?.textContent || "",
          f = c
            .querySelector("f")
            ?.textContent?.match(/HYPERLINK\("#([^"]+)","([^"]+)"\)/);
        cells.push({
          ref,
          x,
          y,
          u,
          v,
          left: sum(widths, 0, x),
          top: sum(heights, 0, y),
          width: sum(widths, x, u + 1),
          height: sum(heights, y, v + 1),
          css,
          link: links[ref] || f?.[1],
          text: f?.[2] ?? (attr(c, "t") === "s" ? strings[raw] : raw),
        });
      }
      const areas =
        read(bookPath).querySelector(
          'definedName[name="_xlnm.Print_Area"][localSheetId="' + i + '"]',
        )?.textContent || "";
      const ranges = Array.from(
        areas.matchAll(/\$[A-Z]\$(\d+):\$[A-Z]\$(\d+)/g),
        (m) => [+m[1] - 1, +m[2]],
      );
      const margins = doc.querySelector("pageMargins");
      const inset = ["top", "right", "bottom", "left"].map(
        (side) => +(attr(margins, side) || 0) * 96,
      );
      return layoutFromPreview({ cells, borders: [...borders], widths, heights, ranges, inset, index: i });
    }
    function output(data, only) {
      const copies = data.copies || [],
        all = names.concat(copies.map((c) => c.name));
      if (
        only == null &&
        !copies.length &&
        !Object.keys(data.cells || {}).length
      )
        return original;
      const out = { ...parts },
        write = (p, d) =>
          (out[p] = fflate.strToU8(typeof d === "string" ? d : serialize(d)));
      const book = read(bookPath),
        rels = read(relPath),
        types = read(typesPath),
        defs = list(book, "definedName");
      const sheets = list(book, "sheet"),
        relsList = list(rels, "Relationship");
      const sheetRel = (i) =>
        relsList.find((n) => attr(n, "Id") === attr(sheets[i], "r:id"));
      const view = book.querySelector("workbookView");
      if (only != null) {
        view.setAttribute("activeTab", "0");
        view.setAttribute("firstSheet", "0");
      }
      for (let i = 0; i < all.length; i++) {
        const copy = copies[i - names.length],
          src = copy ? copy.src : i,
          keep = only == null || i === only;
        if (!keep) {
          if (!copy) {
            sheetRel(i).remove();
            sheets[i].remove();
            delete out[path(i)];
            types.querySelector('[PartName="/' + path(i) + '"]')?.remove();
          }
          continue;
        }
        if (copy) {
          const id = "rIdSop" + i;
          const sheet = part(book.querySelector("sheets"), "sheet", {
            name: copy.name,
            sheetId: 1000 + i,
          });
          sheet.setAttributeNS(rel, "r:id", id);
          part(rels.documentElement, "Relationship", {
            Id: id,
            Type: rel + "/worksheet",
            Target: path(i).slice(3),
          });
          part(types.documentElement, "Override", {
            PartName: "/" + path(i),
            ContentType:
              "application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml",
          });
          for (const n of defs.filter(
            (n) => +attr(n, "localSheetId") === src,
          )) {
            const clone = n.cloneNode(true);
            clone.setAttribute("localSheetId", only == null ? i : 0);
            clone.textContent = n.textContent
              .replaceAll("'" + names[src] + "'!", "'" + copy.name + "'!")
              .replaceAll(names[src] + "!", "'" + copy.name + "'!");
            book.querySelector("definedNames").append(clone);
          }
        }
        const changes = data.cells?.[i] || {};
        if (!copy && only == null && !Object.keys(changes).length) continue;
        const d = read(path(src)),
          images = [];
        if (only != null) {
          d.querySelector("hyperlinks")?.remove();
          for (const f of list(d, "f")) {
            const label = f.textContent.match(/,"([^"]+)"\)/)?.[1];
            if (label) {
              const c = f.parentElement;
              c.replaceChildren();
              c.setAttribute("t", "inlineStr");
              part(part(c, "is", {}), "t", {}).textContent = label;
            }
          }
        }
        for (const c of list(d, "c")) {
          const ref = attr(c, "r"),
            value = changes[ref];
          if (!value) continue;
          if (value.image) {
            images.push({ ...value, ref });
          }
          c.replaceChildren();
          c.setAttribute("t", "inlineStr");
          const t = part(part(c, "is", {}), "t", {});
          t.setAttributeNS(
            "http://www.w3.org/XML/1998/namespace",
            "xml:space",
            "preserve",
          );
          t.textContent = value.text || "";
        }
        if (images.length) draw(i, d, images, types, write, out, layout(src));
        if (only != null) {
          // Never include other recipes in an exported sheet's shared string pool.
          const pool = read("xl/sharedStrings.xml"),
            items = list(pool, "si"),
            used = new Map();
          const refs = list(d, 'c[t="s"] > v');
          for (const v of refs) {
            const old = v.textContent;
            if (!used.has(old)) used.set(old, used.size);
            v.textContent = used.get(old);
          }
          pool.documentElement.replaceChildren(
            ...Array.from(used.keys(), (key) => items[key]),
          );
          pool.documentElement.setAttribute("count", refs.length);
          pool.documentElement.setAttribute("uniqueCount", used.size);
          write("xl/sharedStrings.xml", pool);
        }
        write(path(i), d);
      }
      if (only != null)
        for (const n of defs) {
          if (+attr(n, "localSheetId") !== only) n.remove();
          else n.setAttribute("localSheetId", 0);
        }
      if (only != null || copies.length) {
        write(bookPath, book);
        write(relPath, rels);
      }
      write(typesPath, types);
      return fflate.zipSync(out, { level: 6 });
    }
    return { names, layout, output };
  }
  function draw(i, d, images, types, write, out, layout) {
    const base = "sop" + i,
      rels = "http://schemas.openxmlformats.org/package/2006/relationships";
    const wrap = (s) =>
      '<Relationships xmlns="' + rels + '">' + s + "</Relationships>";
    const drawing = part(d.documentElement, "drawing", {});
    drawing.setAttributeNS(rel, "r:id", "rIdPic");
    write(
      "xl/worksheets/_rels/sheet" + (i + 1) + ".xml.rels",
      wrap(
        '<Relationship Id="rIdPic" Type="' +
          rel +
          '/drawing" Target="../drawings/' +
          base +
          '.xml"/>',
      ),
    );
    part(types.documentElement, "Override", {
      PartName: "/xl/drawings/" + base + ".xml",
      ContentType: "application/vnd.openxmlformats-officedocument.drawing+xml",
    });
    let links = "",
      anchors = "";
    images.forEach(({ ref, image }, j) => {
      const cell = layout.cells.find((c) => c.ref === ref);
      if (!cell || !/^data:image\/jpeg;base64,/.test(image))
        throw Error("图片无效");
      const name = base + "-" + j + ".jpg";
      out["xl/media/" + name] = bytes(image.split(",")[1]);
      part(types.documentElement, "Override", {
        PartName: "/xl/media/" + name,
        ContentType: "image/jpeg",
      });
      links +=
        '<Relationship Id="pic' +
        j +
        '" Type="' +
        rel +
        '/image" Target="../media/' +
        name +
        '"/>';
      const marker = (tag, x, y) =>
        "<xdr:" +
        tag +
        "><xdr:col>" +
        x +
        "</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>" +
        y +
        "</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:" +
        tag +
        ">";
      anchors +=
        "<xdr:twoCellAnchor>" +
        marker("from", cell.x, cell.y) +
        marker("to", cell.u + 1, cell.v + 1) +
        '<xdr:pic><xdr:nvPicPr><xdr:cNvPr id="' +
        (j + 1) +
        '" name="' +
        name +
        '"/><xdr:cNvPicPr/></xdr:nvPicPr><xdr:blipFill><a:blip r:embed="pic' +
        j +
        '"/><a:stretch><a:fillRect/></a:stretch></xdr:blipFill><xdr:spPr><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></xdr:spPr></xdr:pic><xdr:clientData/></xdr:twoCellAnchor>';
    });
    write("xl/drawings/_rels/" + base + ".xml.rels", wrap(links));
    write(
      "xl/drawings/" + base + ".xml",
      '<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="' +
        rel +
        '">' +
        anchors +
        "</xdr:wsDr>",
    );
  }
  return { open, layoutFromPreview };
})();
