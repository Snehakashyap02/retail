// Minimal Visual Builder using Konva.js
// Handles: upload assets, add to canvas, basic transforms, template suggestions,
// guideline checks, and export multi-size images to backend /export

document.addEventListener('DOMContentLoaded', function () {
  // Canvas sizes for export
  const EXPORT_SIZES = {
    square: { w: 1080, h: 1080 },
    landscape: { w: 1200, h: 628 },
    story: { w: 1080, h: 1920 },
  };

  try {
    // Konva stage + layer
    const container = document.getElementById('canvas-container');
    if (!container) throw new Error('Missing #canvas-container element');
    const stage = new Konva.Stage({
      container: container,
      width: 720,
      height: 720,
    });
  const layer = new Konva.Layer();
  stage.add(layer);

  // Quick selection info
    const selectionInfo = document.getElementById('selection-info');
    if (!selectionInfo) throw new Error('Missing #selection-info element');

  // Asset list
    const assetListEl = document.getElementById('asset-list');
    const uploadForm = document.getElementById('upload-form');
    const assetInput = document.getElementById('asset-input');
    if (!assetListEl || !uploadForm || !assetInput) throw new Error('Missing asset UI elements');

    // Buttons
    const applyTemplateBtn = document.getElementById('apply-template-btn');
    const templateSelect = document.getElementById('template-select');
    const applyColorsBtn = document.getElementById('apply-colors-btn');
    const brandPrimary = document.getElementById('brand-color-primary');
    const brandSecondary = document.getElementById('brand-color-secondary');
    const addCtaBtn = document.getElementById('add-cta-btn');
    const resetCanvasBtn = document.getElementById('reset-canvas-btn');
    const runChecksBtn = document.getElementById('run-checks-btn');
    const guidelineResults = document.getElementById('guideline-results');
    const exportBtn = document.getElementById('export-btn');
    const exportStatus = document.getElementById('export-status');

    if (!applyTemplateBtn || !templateSelect || !applyColorsBtn || !brandPrimary || !addCtaBtn || !resetCanvasBtn || !runChecksBtn || !exportBtn) {
      throw new Error('Missing one or more control buttons in the DOM');
    }

  // Keep an index of loaded assets
  const assets = [];

  // ---------- Undo / Redo ----------
  const history = { stack: [], pos: -1 };
  function pushHistory() {
    try {
      const snap = serializeCanvas();
      // if we are not at the end, truncate
      if (history.pos < history.stack.length - 1) history.stack = history.stack.slice(0, history.pos + 1);
      history.stack.push(JSON.stringify(snap));
      history.pos = history.stack.length - 1;
      // cap history
      if (history.stack.length > 40) { history.stack.shift(); history.pos = history.stack.length - 1; }
    } catch (e) { console.error('pushHistory failed', e); }
  }
  function canUndo() { return history.pos > 0; }
  function canRedo() { return history.pos < history.stack.length - 1; }
  function undo() {
    if (!canUndo()) return showToast('Nothing to undo','error');
    history.pos -= 1;
    const obj = JSON.parse(history.stack[history.pos]);
    loadDesignObject(obj);
    showToast('Undo');
  }
  function redo() {
    if (!canRedo()) return showToast('Nothing to redo','error');
    history.pos += 1;
    const obj = JSON.parse(history.stack[history.pos]);
    loadDesignObject(obj);
    showToast('Redo');
  }


  // Helpers
  function createThumb(asset) {
    const div = document.createElement('div');
    div.className = 'asset-thumb';
    div.title = asset.filename;

    const img = document.createElement('img');
    img.src = asset.url;
    div.appendChild(img);

    const span = document.createElement('span');
    span.textContent = asset.filename;
    div.appendChild(span);

    // Click to add to canvas
    div.addEventListener('click', () => {
      addImageToCanvas(asset.url, asset.filename);
    });

    // Right-click to remove background
    div.addEventListener('contextmenu', (ev) => {
      ev.preventDefault();
      runRemoveBg(asset);
    });

    return div;
  }

  function registerAsset(asset) {
    assets.push(asset);
    const thumb = createThumb(asset);
    assetListEl.prepend(thumb);
    // push history when a new asset is registered
    try { pushHistory(); } catch (e) {}
  }

  // Upload handler
  uploadForm.addEventListener('submit', (e) => {
    e.preventDefault();
  });

  assetInput.addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const fd = new FormData();
    fd.append('file', file);
    const res = await fetch('/upload_asset', { method: 'POST', body: fd });
    const json = await res.json();
    if (json.success) {
      registerAsset({ url: json.url, filename: json.filename, type: 'product' });
    } else {
      alert('Upload failed: ' + (json.message || 'unknown'));
    }
    assetInput.value = '';
  });

  // Add image to canvas
  async function addImageToCanvas(url, filename) {
    const imageObj = new Image();
    imageObj.crossOrigin = 'Anonymous';
    imageObj.src = url;
    await imageLoaded(imageObj);

    const kImage = new Konva.Image({
      image: imageObj,
      x: stage.width() / 2 - imageObj.width / 4,
      y: stage.height() / 2 - imageObj.height / 4,
      width: imageObj.width / 2,
      height: imageObj.height / 2,
      draggable: true,
      rotation: 0,
    });

    kImage.setAttr('meta', { filename: filename, role: 'product' });

    layer.add(kImage);
    layer.draw();

    attachTransformer(kImage);
  }

  function imageLoaded(img) {
    return new Promise((resolve) => {
      if (img.complete && img.naturalWidth) resolve(true);
      else img.onload = () => resolve(true);
    });
  }

  // Transformer
  const tr = new Konva.Transformer({
    rotateEnabled: true,
    enabledAnchors: ['top-left', 'top-right', 'bottom-left', 'bottom-right'],
  });
  layer.add(tr);

  function attachTransformer(node) {
    node.on('click', (ev) => {
      tr.nodes([node]);
      layer.draw();
      showSelectionInfo(node);
    });

    node.on('dragend transformend', () => {
      layer.draw();
      try { pushHistory(); } catch (e) {}
    });
  }

  stage.on('click', (e) => {
    if (e.target === stage) {
      tr.nodes([]);
      selectionInfo.textContent = 'No element selected';
      layer.draw();
    }
  });

  // Keyboard shortcuts: Delete to remove selection, Ctrl+Z / Ctrl+Y for undo/redo
  window.addEventListener('keydown', (ev) => {
    if (ev.key === 'Delete' || ev.key === 'Backspace') {
      const nodes = tr.nodes();
      if (nodes && nodes.length) {
        nodes.forEach(n => n.destroy());
        tr.nodes([]);
        layer.draw();
        try { pushHistory(); } catch (e) {}
      }
    }
    if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'z') {
      ev.preventDefault(); undo();
    }
    if ((ev.ctrlKey || ev.metaKey) && (ev.key.toLowerCase() === 'y' || (ev.shiftKey && ev.key.toLowerCase()==='z'))) {
      ev.preventDefault(); redo();
    }
  });

  function showSelectionInfo(node) {
    const meta = node.getAttr('meta') || {};
    const txt = `${meta.filename || 'element'} — ${Math.round(node.x())}x${Math.round(node.y())} ${Math.round(
      node.rotation()
    )}°`;
    selectionInfo.textContent = txt;
  }

    // Add CTA text
    addCtaBtn.addEventListener('click', () => {
    const text = new Konva.Text({
      x: 40,
      y: stage.height() - 140,
      text: 'Buy Now',
      fontSize: 36,
      fontFamily: 'Inter, Arial',
      fill: brandPrimary.value || '#ff5722',
      draggable: true,
    });
    text.setAttr('meta', { role: 'cta', fontSize: 36 });
    layer.add(text);
    attachTransformer(text);
    layer.draw();
    try { pushHistory(); } catch (e) {}
  });

    resetCanvasBtn.addEventListener('click', () => {
    layer.destroyChildren();
    layer.add(tr);
    layer.draw();
      try { pushHistory(); } catch (e) {}
  });

  // Remove background via server
  async function runRemoveBg(asset) {
    const ok = confirm('Remove background from this asset? (server-side rembg)');
    if (!ok) return;
    const res = await fetch('/remove_bg', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ image_url: asset.url }) });
    const json = await res.json();
    if (json.success) {
      const newUrl = json.url;
      registerAsset({ url: newUrl, filename: newUrl.split('/').pop(), type: asset.type });
      alert('Background removed and new asset added.');
    } else {
      alert('Remove background failed: ' + (json.message || 'unknown'));
    }
  }

  // Template application
  applyTemplateBtn.addEventListener('click', async () => {
    const tpl = templateSelect.value;
    if (!tpl) return;

    if (tpl === 'hero-image') {
      alert('Applying hero template: manual action will place first asset as hero');
      if (assets.length > 0) addImageToCanvas(assets[0].url, assets[0].filename);
    } else if (tpl === 'grid-2') {
      // place first two assets side-by-side
      if (assets.length >= 2) {
        addImageToCanvas(assets[0].url, assets[0].filename);
        addImageToCanvas(assets[1].url, assets[1].filename);
      }
    } else if (tpl === 'logo-top') {
      if (assets.length > 0) {
        const logo = assets.find(a => a.type === 'logo') || assets[0];
        const imageObj = new Image();
        imageObj.crossOrigin = 'Anonymous';
        imageObj.src = logo.url;
        await imageLoaded(imageObj);
        const kImage = new Konva.Image({
          image: imageObj,
          x: 20,
          y: 20,
          width: 160,
          height: (imageObj.height / imageObj.width) * 160,
          draggable: true,
        });
        kImage.setAttr('meta', { filename: logo.filename, role: 'logo' });
        layer.add(kImage);
        attachTransformer(kImage);
        layer.draw();
      }
    }
  });

    // Apply color palette hints
    applyColorsBtn.addEventListener('click', () => {
    // color CTA and selection outline
    const c = brandPrimary.value;
    const nodes = layer.getChildren((n) => n instanceof Konva.Text);
    nodes.each((t) => t.fill(c));
    layer.draw();
  });

  // Guideline checks
    runChecksBtn.addEventListener('click', async () => {
      const payload = buildCanvasPayload();
      try {
        const res = await fetch('/validate', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ canvas: payload }) });
        const json = await res.json();
        guidelineResults.innerHTML = '';
        if (json.success) {
          json.results.forEach(r => {
            const li = document.createElement('li');
            li.className = 'check-item';
            const icon = document.createElement('span');
            icon.className = 'check-icon ' + (r.pass ? 'pass' : 'fail');
            icon.textContent = r.pass ? '✓' : '✕';
            li.appendChild(icon);
            const txt = document.createElement('div');
            txt.textContent = r.message;
            li.appendChild(txt);
            guidelineResults.appendChild(li);
          });
        } else {
          guidelineResults.innerHTML = '<li class="check-item">Validation failed</li>';
        }
      } catch (err) {
        console.error('Validation request failed', err);
        guidelineResults.innerHTML = '<li class="check-item">Validation request failed</li>';
      }
    });

  function buildCanvasPayload() {
    const c = { width: stage.width(), height: stage.height(), elements: [] };
    layer.getChildren(node => node !== tr).each((n) => {
      const meta = n.getAttr('meta') || {};
      if (n.className === 'Image') {
        c.elements.push({ type: 'image', x: n.x(), y: n.y(), width: n.width() * n.scaleX(), height: n.height() * n.scaleY(), rotation: n.rotation(), meta });
      } else if (n.className === 'Text') {
        c.elements.push({ type: 'text', x: n.x(), y: n.y(), width: n.width(), height: n.height(), rotation: n.rotation(), meta: Object.assign({ fontSize: n.fontSize() }, meta) });
      }
    });
    return c;
  }

  // Export flow: render stage to multiple sizes and send base64 images to /export
    exportBtn.addEventListener('click', async () => {
    exportStatus.textContent = 'Preparing exports...';
    const images = {};
    for (const [key, size] of Object.entries(EXPORT_SIZES)) {
      const scale = size.w / stage.width();
      const dataUrl = stage.toDataURL({ pixelRatio: scale });
      images[key] = dataUrl;
    }

    exportStatus.textContent = 'Uploading and compressing...';
    const res = await fetch('/export', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ images }) });
    if (res.ok) {
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'retail_creatives.zip';
      a.click();
      exportStatus.textContent = 'Download started.';
    } else {
      const json = await res.json().catch(() => ({}));
      exportStatus.textContent = 'Export failed: ' + (json.message || res.statusText);
    }
  });

    // Suggestions (calls server /suggest)
    async function fetchSuggestions() {
    const payload = { assets: assets.map(a => ({ filename: a.filename, url: a.url, type: a.type })), canvas: { width: stage.width(), height: stage.height() } };
    const res = await fetch('/suggest', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
    const json = await res.json();
    if (json.success) {
      // simple: just log suggestions (UI can be extended)
      console.log('Suggestions:', json.suggestions);
    }
  }

  // Kick off suggestions periodically
  setInterval(fetchSuggestions, 30 * 1000);

    // Start with a placeholder background canvas size
    function setCanvasSize(w, h) {
      stage.width(w);
      stage.height(h);
      stage.draw();
    }

    // init
    setCanvasSize(720, 720);
    // UI helpers: small toast notification
    function showToast(msg, type = 'info') {
      let el = document.getElementById('__toast');
      if (!el) {
        el = document.createElement('div');
        el.id = '__toast';
        el.style.position = 'fixed';
        el.style.right = '18px';
        el.style.bottom = '18px';
        el.style.zIndex = 9999;
        document.body.appendChild(el);
      }
      const item = document.createElement('div');
      item.textContent = msg;
      item.style.background = type === 'error' ? 'linear-gradient(90deg,#ff7a7a,#ff5252)' : 'linear-gradient(90deg,#7c5cff,#5a42ff)';
      item.style.color = '#fff';
      item.style.padding = '10px 12px';
      item.style.borderRadius = '10px';
      item.style.marginTop = '8px';
      item.style.boxShadow = '0 8px 24px rgba(8,12,30,0.5)';
      el.appendChild(item);
      setTimeout(() => { item.style.opacity = '0'; item.style.transform = 'translateY(-8px)'; setTimeout(()=>item.remove(),400); }, 2800);
    }

    // Hook template buttons in the left panel
    document.querySelectorAll('.tpl-thumb').forEach(btn => {
      btn.addEventListener('click', (ev) => {
        const tpl = btn.getAttribute('data-tpl');
        if (tpl && typeof applyTemplate === 'function') {
          applyTemplate(tpl);
          showToast('Applied template: ' + tpl);
        }
      });
    });

    // Preview: quick modal showing a larger image
    const previewBtn = document.getElementById('preview-btn');
    if (previewBtn) {
      previewBtn.addEventListener('click', () => {
        const dataUrl = stage.toDataURL({ pixelRatio: 2 });
        const w = window.open('');
        if (w) {
          w.document.write(`<title>Preview</title><img src="${dataUrl}" style="max-width:100%;display:block;margin:20px auto;"/>`);
        } else {
          showToast('Popup blocked — allow popups to use Preview', 'error');
        }
      });
    }

    // Zoom controls
    let zoom = 1.0;
    const zoomIn = document.getElementById('zoom-in');
    const zoomOut = document.getElementById('zoom-out');
    const zoomLevelEl = document.getElementById('zoom-level');
    function updateZoom() {
      const ctn = container;
      ctn.style.transformOrigin = 'top left';
      ctn.style.transform = `scale(${zoom})`;
      if (zoomLevelEl) zoomLevelEl.textContent = Math.round(zoom * 100) + '%';
    }
    if (zoomIn) zoomIn.addEventListener('click', () => { zoom = Math.min(2.0, +(zoom + 0.1).toFixed(2)); updateZoom(); });
    if (zoomOut) zoomOut.addEventListener('click', () => { zoom = Math.max(0.5, +(zoom - 0.1).toFixed(2)); updateZoom(); });

    // Toggle left panel collapse
    const toggleLeftBtn = document.getElementById('toggle-left');
    if (toggleLeftBtn) {
      toggleLeftBtn.addEventListener('click', () => {
        const layout = document.querySelector('.layout');
        if (layout) {
          layout.classList.toggle('collapsed-left');
          showToast('Toggled left panel');
        }
      });
    }

    // Load sample assets (public placeholder images)
    const loadSamplesBtn = document.getElementById('load-samples');
    if (loadSamplesBtn) {
      loadSamplesBtn.addEventListener('click', async () => {
        const sampleUrls = [
          'https://picsum.photos/id/1062/800/800',
          'https://picsum.photos/id/237/800/800',
          'https://picsum.photos/id/1074/800/800'
        ];
        showToast('Loading sample assets...');
        for (let i = 0; i < sampleUrls.length; i++) {
          const url = sampleUrls[i];
          const name = 'sample_' + (i + 1) + '.jpg';
          try {
            // register without uploading to server (client-side only)
            registerAsset({ url: url, filename: name, type: i === 0 ? 'logo' : 'product' });
          } catch (err) {
            console.error('Sample load failed for', url, err);
          }
        }
        showToast('Sample assets loaded');
      });
    }

    // Simple onboarding modal (shows once per session)
    function showOnboarding() {
      if (sessionStorage.getItem('seenOnboarding')) return;
      const backdrop = document.createElement('div');
      backdrop.className = 'modal-backdrop';
      const modal = document.createElement('div');
      modal.className = 'modal';
      modal.innerHTML = `
        <h3>Welcome to Retail Media Creative Builder</h3>
        <p>Use the left panel to upload assets or load sample images. Drag items onto the canvas, add a CTA, then export multi-size creatives.</p>
        <div style="display:flex;gap:8px;margin-top:12px;">
          <button id="onboard-load" class="btn btn-secondary">Load Samples</button>
          <button id="onboard-close" class="btn btn-ghost">Close</button>
        </div>
      `;
      backdrop.appendChild(modal);
      document.body.appendChild(backdrop);
      document.getElementById('onboard-close').addEventListener('click', () => { backdrop.remove(); sessionStorage.setItem('seenOnboarding','1'); });
      document.getElementById('onboard-load').addEventListener('click', () => { document.getElementById('load-samples').click(); backdrop.remove(); sessionStorage.setItem('seenOnboarding','1'); });
    }
    showOnboarding();

    // ---------- Save / Load design (JSON) ----------
    const saveBtn = document.getElementById('save-design');
    const downloadBtn = document.getElementById('download-design');
    const uploadInput = document.getElementById('upload-design-input');

    function serializeCanvasSync() {
      const payload = buildCanvasPayload();
      // Also capture text content and CTA group details
      const elements = [];
      layer.getChildren(node => node !== tr).each((n) => {
        const meta = n.getAttr('meta') || {};
        if (n.className === 'Image' || meta.role === 'product' || meta.role === 'logo') {
          // shallow meta reference only
          elements.push({ type: 'image', x: n.x(), y: n.y(), width: n.width() * n.scaleX(), height: n.height() * n.scaleY(), rotation: n.rotation(), meta });
        } else if (n.className === 'Text') {
          elements.push({ type: 'text', x: n.x(), y: n.y(), text: n.text(), fontSize: n.fontSize(), rotation: n.rotation(), meta });
        } else if (n.getAttr && n.getAttr('nodeType') === 'CTA') {
          const rect = n.findOne('Rect');
          const text = n.findOne('Text');
          elements.push({ type: 'cta', x: n.x(), y: n.y(), rotation: n.rotation(), meta: { rectFill: rect ? rect.fill() : null, text: text ? text.text() : '' } });
        }
      });

      return { canvas: { width: stage.width(), height: stage.height(), elements } };
    }

    // Async serializer which can embed image data when requested.
    async function serializeCanvas(embedAssets = false) {
      const base = serializeCanvasSync();
      if (!embedAssets) return base;

      // iterate image elements and embed data URLs where possible
      const els = base.canvas.elements;
      for (let i = 0; i < els.length; i++) {
        const e = els[i];
        if (e.type === 'image') {
          // attempt to find the corresponding Konva image node to extract data
          const nodes = layer.getChildren(node => node !== tr).toArray();
          const match = nodes.find(n => {
            try {
              const m = n.getAttr && n.getAttr('meta');
              return m && (m.filename === (e.meta && e.meta.filename) || m.role === (e.meta && e.meta.role));
            } catch (err) { return false; }
          });
          if (match && match.className === 'Image') {
            const imgEl = match.image();
            try {
              const tmp = document.createElement('canvas');
              tmp.width = imgEl.naturalWidth || imgEl.width;
              tmp.height = imgEl.naturalHeight || imgEl.height;
              const ctx = tmp.getContext('2d');
              ctx.drawImage(imgEl, 0, 0, tmp.width, tmp.height);
              const dataUrl = tmp.toDataURL('image/png');
              e.meta = Object.assign({}, e.meta, { dataUrl });
            } catch (err) {
              // cross-origin or other issues — fall back to original url if present
              if (e.meta && e.meta.url) e.meta.dataUrl = null;
            }
          } else {
            // no matching konva node — if meta.url exists we try to fetch and convert
            if (e.meta && e.meta.url) {
              try {
                const resp = await fetch(e.meta.url, { mode: 'cors' });
                const blob = await resp.blob();
                const reader = new FileReader();
                const dataUrl = await new Promise((resolve, reject) => {
                  reader.onload = () => resolve(reader.result);
                  reader.onerror = reject;
                  reader.readAsDataURL(blob);
                });
                e.meta = Object.assign({}, e.meta, { dataUrl });
              } catch (err) {
                // ignore — embedding failed
              }
            }
          }
        }
      }

      return base;
    }

    // Embeds remote image assets into the design object as data URLs.
    // This is best-effort and will skip assets that fail to fetch or exceed size limits.
    async function embedAssetsInDesign(designObj, maxSizeMB = 8) {
      if (!designObj || !designObj.canvas || !Array.isArray(designObj.canvas.elements)) return;
      const els = designObj.canvas.elements;
      for (let i = 0; i < els.length; i++) {
        const e = els[i];
        if (e.type !== 'image') continue;
        // already embedded
        if (e.meta && e.meta.dataUrl) continue;

        const url = (e.meta && (e.meta.url || e.meta.src)) || null;
        if (!url) continue;

        try {
          const resp = await fetch(url, { mode: 'cors' });
          if (!resp.ok) continue;
          const blob = await resp.blob();
          const sizeMB = blob.size / (1024 * 1024);
          if (sizeMB > maxSizeMB) {
            console.warn('Skipping embedding large asset:', url, sizeMB.toFixed(2) + 'MB');
            // mark that embedding was skipped due to size
            e.meta = Object.assign({}, e.meta, { embedded: false, embedReason: 'too_large', sizeMB: sizeMB.toFixed(2) });
            continue;
          }
          const reader = new FileReader();
          const dataUrl = await new Promise((resolve, reject) => {
            reader.onload = () => resolve(reader.result);
            reader.onerror = reject;
            reader.readAsDataURL(blob);
          });
          e.meta = Object.assign({}, e.meta, { dataUrl, embedded: true });
        } catch (err) {
          console.warn('Failed to embed asset', url, err);
          e.meta = Object.assign({}, e.meta, { embedded: false, embedReason: 'fetch_error' });
        }
      }
    }

    function clearCanvas() {
      layer.destroyChildren();
      layer.add(tr);
      layer.draw();
    }

    async function loadDesignObject(obj) {
      if (!obj || !obj.canvas) return;
      clearCanvas();
      const els = obj.canvas.elements || [];
      for (const e of els) {
        try {
          if (e.type === 'image') {
            // register and add image
            registerAsset({ url: e.meta && e.meta.url ? e.meta.url : e.meta && e.meta.filename ? ('/static/uploads/' + e.meta.filename) : e.meta && e.meta.src ? e.meta.src : '', filename: e.meta && e.meta.filename ? e.meta.filename : 'imported.jpg', type: e.meta && e.meta.role ? e.meta.role : 'product' });
            // adding to canvas from URL directly
            if (e.meta && (e.meta.url || e.meta.src)) {
              await addImageToCanvas(e.meta.url || e.meta.src, e.meta.filename || 'imported');
            }
          } else if (e.type === 'text') {
            const t = new Konva.Text({ x: e.x || 40, y: e.y || 40, text: e.text || '', fontSize: e.fontSize || 20, fill: '#fff', draggable: true });
            t.setAttr('meta', e.meta || {});
            layer.add(t);
            attachTransformer(t);
          } else if (e.type === 'cta') {
            // recreate CTA group
            const group = new Konva.Group({ x: e.x || 40, y: e.y || 40, draggable: true });
            group.setAttr('nodeType', 'CTA');
            const rect = new Konva.Rect({ width: 180, height: 48, cornerRadius: 24, fill: (e.meta && e.meta.rectFill) || brandPrimary.value || '#ff5722', opacity: 0.95, shadowBlur: 10, shadowOpacity: 0.3 });
            const text = new Konva.Text({ text: (e.meta && e.meta.text) || 'Shop Now', fontSize: 18, fontFamily: 'Inter', fill: '#fff', align: 'center', verticalAlign: 'middle', width: 180, height: 48 });
            group.add(rect); group.add(text);
            group.setAttr('meta', { role: 'cta' });
            layer.add(group);
            attachTransformer(group);
          }
        } catch (err) {
          console.error('Failed to restore element', e, err);
        }
      }
      layer.draw();
      showToast('Design loaded');
    }

    // Save to localStorage (optionally embedding assets)
    async function saveToLocal() {
      try {
        const embed = document.getElementById('embed-assets') && document.getElementById('embed-assets').checked;
        const data = await serializeCanvas(embed);
        localStorage.setItem('rmcb_design', JSON.stringify(data));
        showToast('Design saved locally');
      } catch (err) {
        console.error(err);
        showToast('Save failed', 'error');
      }
    }

    // Load from localStorage
    function loadFromLocal() {
      try {
        const raw = localStorage.getItem('rmcb_design');
        if (!raw) { showToast('No saved design found', 'error'); return; }
        const obj = JSON.parse(raw);
        loadDesignObject(obj);
      } catch (err) { showToast('Load failed', 'error'); }
    }

    // Download JSON (optionally embed assets)
    async function downloadDesign() {
      const embed = document.getElementById('embed-assets') && document.getElementById('embed-assets').checked;
        (async function(){
          const data = await serializeCanvas(embed);
          const embed = document.getElementById('embed-assets-checkbox');
          if (embed && embed.checked) {
            showToast('Embedding assets into JSON (may be large)...');
            await embedAssetsInDesign(data);
          }
          const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url; a.download = 'design.json'; a.click(); a.remove(); URL.revokeObjectURL(url);
          showToast('Design downloaded');
        })();
    }

    // Upload JSON input
    if (uploadInput) {
      uploadInput.addEventListener('change', (ev) => {
        const f = ev.target.files && ev.target.files[0];
        if (!f) return;
        const reader = new FileReader();
        reader.onload = () => {
          try {
            const obj = JSON.parse(reader.result);
            loadDesignObject(obj);
          } catch (err) { showToast('Invalid design JSON', 'error'); }
        };
        reader.readAsText(f);
      });
    }

    if (saveBtn) saveBtn.addEventListener('click', saveToLocal);
    if (downloadBtn) downloadBtn.addEventListener('click', downloadDesign);

    // Save to server
    const saveServerBtn = document.getElementById('save-server');
    async function saveToServer() {
      try {
        const embed = document.getElementById('embed-assets') && document.getElementById('embed-assets').checked;
        const design = await serializeCanvas(embed);
        const payload = { name: prompt('Name for design', 'My Design') || 'My Design', design };
        const res = await fetch('/designs/save', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
        const json = await res.json();
        if (json.success) showToast('Design saved to server');
        else showToast('Server save failed', 'error');
      } catch (err) { console.error(err); showToast('Server save failed', 'error'); }
    }
    if (saveServerBtn) saveServerBtn.addEventListener('click', saveToServer);

    // My Designs modal: list, load, delete
    const myDesignsBtn = document.getElementById('my-designs');
    async function openMyDesigns() {
      try {
        const res = await fetch('/designs');
        const json = await res.json();
        if (!json.success) { showToast('Failed to list designs', 'error'); return; }
        const backdrop = document.createElement('div'); backdrop.className = 'modal-backdrop';
        const modal = document.createElement('div'); modal.className = 'modal';
        modal.innerHTML = `<h3>My Designs</h3><div id="design-list" style="max-height:320px;overflow:auto;margin-top:8px"></div><div class="modal-actions"><button id="close-designs" class="btn btn-ghost">Close</button></div>`;
        backdrop.appendChild(modal); document.body.appendChild(backdrop);
        const listEl = modal.querySelector('#design-list');
        json.designs.forEach(d => {
          const row = document.createElement('div'); row.style.display='flex'; row.style.justifyContent='space-between'; row.style.alignItems='center'; row.style.margin='6px 0';
          const title = document.createElement('div'); title.textContent = d.name; title.style.flex='1';
          const actions = document.createElement('div'); actions.style.display='flex'; actions.style.gap='6px';
          const loadBtn = document.createElement('button'); loadBtn.className='btn btn-secondary btn-small'; loadBtn.textContent='Load';
          loadBtn.addEventListener('click', async () => { const g = await fetch('/designs/'+d.id); const j = await g.json(); if (j.success) { loadDesignObject(j.design); backdrop.remove(); } else showToast('Load failed','error'); });
          const delBtn = document.createElement('button'); delBtn.className='btn btn-ghost btn-small'; delBtn.textContent='Delete';
          delBtn.addEventListener('click', async () => { if(!confirm('Delete this design?')) return; const r = await fetch('/designs/'+d.id, { method: 'DELETE' }); const jr = await r.json(); if (jr.success) { row.remove(); showToast('Deleted'); } else showToast('Delete failed','error'); });
          actions.appendChild(loadBtn); actions.appendChild(delBtn);
          row.appendChild(title); row.appendChild(actions); listEl.appendChild(row);
        });
        modal.querySelector('#close-designs').addEventListener('click', () => backdrop.remove());
      } catch (err) { console.error(err); showToast('Failed to open designs','error'); }
    }
    if (myDesignsBtn) myDesignsBtn.addEventListener('click', openMyDesigns);

    // Auto-save every 18 seconds
    setInterval(() => {
      try { saveToLocal(); } catch (e) {}
    }, 18 * 1000);
  } catch (err) {
    // Fail gracefully and print an error to console so developer can inspect
    console.error('Creative builder initialization failed:', err);
    const status = document.getElementById('export-status') || document.createElement('div');
    status.textContent = 'Initialization error: ' + err.message;
    status.className = 'status error';
  }
});
