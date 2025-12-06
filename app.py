import os
import io
import base64
from datetime import datetime
import json

from flask import (
    Flask,
    render_template,
    request,
    jsonify,
    send_file,
)

from werkzeug.utils import secure_filename

from PIL import Image

# Try to import rembg (for background removal). If not available, we degrade gracefully.
try:
    from rembg import remove as rembg_remove
    REMBG_AVAILABLE = True
except Exception:
    REMBG_AVAILABLE = False

# ------------------------
# Basic Flask Setup
# ------------------------
app = Flask(__name__)
app.config["SECRET_KEY"] = "change_this_in_production"
app.config["UPLOAD_FOLDER"] = os.path.join("static", "uploads")
app.config["MAX_CONTENT_LENGTH"] = 16 * 1024 * 1024  # 16MB max

os.makedirs(app.config["UPLOAD_FOLDER"], exist_ok=True)
DESIGNS_FOLDER = os.path.join("data", "designs")
os.makedirs(DESIGNS_FOLDER, exist_ok=True)


# ------------------------
# Routes
# ------------------------

@app.route("/")
def index():
    """
    Main UI – the web-based creative builder.
    """
    return render_template("index.html")


@app.route("/upload_asset", methods=["POST"])
def upload_asset():
    """
    Upload packshots, logos, backgrounds, etc.
    Returns JSON with the URL for frontend usage.
    """
    if "file" not in request.files:
        return jsonify({"success": False, "message": "No file part"}), 400

    f = request.files["file"]
    if f.filename == "":
        return jsonify({"success": False, "message": "No selected file"}), 400

    filename = secure_filename(f.filename)
    # Add timestamp to avoid name collision
    name, ext = os.path.splitext(filename)
    filename = f"{name}_{int(datetime.now().timestamp())}{ext}"
    save_path = os.path.join(app.config["UPLOAD_FOLDER"], filename)

    f.save(save_path)

    file_url = f"/{save_path.replace(os.sep, '/')}"
    return jsonify(
        {
            "success": True,
            "url": file_url,
            "filename": filename,
        }
    )


@app.route("/remove_bg", methods=["POST"])
def remove_bg():
    """
    Remove background from an uploaded image using rembg (if available).
    Expects JSON: { "image_url": "/static/uploads/..." }
    """
    data = request.get_json()
    image_url = data.get("image_url")
    if not image_url:
        return jsonify({"success": False, "message": "image_url is required"}), 400

    # image_url is like /static/uploads/abc.png
    rel_path = image_url.lstrip("/")
    abs_path = os.path.join(os.getcwd(), rel_path)

    if not os.path.exists(abs_path):
        return jsonify({"success": False, "message": "File not found"}), 404

    # If rembg is not available, just return original URL
    if not REMBG_AVAILABLE:
        return jsonify(
            {
                "success": True,
                "message": "rembg not available, returning original image",
                "url": image_url,
            }
        )

    try:
        with open(abs_path, "rb") as f:
            input_bytes = f.read()

        output_bytes = rembg_remove(input_bytes)

        # Save as PNG with transparency
        name, _ = os.path.splitext(os.path.basename(abs_path))
        out_filename = f"{name}_no_bg.png"
        out_path = os.path.join(app.config["UPLOAD_FOLDER"], out_filename)

        with open(out_path, "wb") as f:
            f.write(output_bytes)

        out_url = f"/{out_path.replace(os.sep, '/')}"
        return jsonify({"success": True, "url": out_url})
    except Exception as e:
        return jsonify({"success": False, "message": str(e)}), 500


@app.route('/validate', methods=['POST'])
def validate():
    """
    Basic guideline validation endpoint.
    Expects JSON: { "canvas": { "width":int, "height":int, "elements": [ {type:'image'|'text', x,y,width,height,rotation,meta:{filename,role}} ] } }

    Returns list of checks with pass/fail and messages.
    """
    payload = request.get_json() or {}
    canvas = payload.get('canvas') or {}
    elements = canvas.get('elements', [])

    results = []

    # Rule: must have at least one product image
    product_images = [e for e in elements if e.get('type') == 'image' and e.get('meta', {}).get('role') in ('product', None)]
    if len(product_images) >= 1:
        results.append({'id': 'product_presence', 'pass': True, 'message': 'Product image present.'})
    else:
        results.append({'id': 'product_presence', 'pass': False, 'message': 'No product image found.'})

    # Rule: logo size relative to canvas - should not exceed 20% width
    logos = [e for e in elements if e.get('meta', {}).get('role') == 'logo']
    if logos:
        biggest_logo = max(logos, key=lambda l: l.get('width', 0))
        logo_width = biggest_logo.get('width', 0)
        canvas_width = canvas.get('width', 1)
        if canvas_width and (logo_width / canvas_width) <= 0.22:
            results.append({'id': 'logo_size', 'pass': True, 'message': 'Logo size is within recommended bounds.'})
        else:
            results.append({'id': 'logo_size', 'pass': False, 'message': 'Logo appears too large relative to canvas.'})
    else:
        results.append({'id': 'logo_presence', 'pass': False, 'message': 'No logo detected; ensure brand visibility.'})

    # Rule: CTA presence
    ctas = [e for e in elements if e.get('type') == 'text' and e.get('meta', {}).get('role') == 'cta']
    if ctas:
        results.append({'id': 'cta_presence', 'pass': True, 'message': 'CTA text present.'})
    else:
        results.append({'id': 'cta_presence', 'pass': False, 'message': 'Add a clear CTA (e.g., Buy now).'} )

    # Simple contrast check: if there's background image then ensure at least one text element exists with large size
    texts = [e for e in elements if e.get('type') == 'text']
    if texts:
        large_text = any(t.get('meta', {}).get('fontSize', 24) >= 20 for t in texts)
        if large_text:
            results.append({'id': 'readable_text', 'pass': True, 'message': 'Text size appears readable.'})
        else:
            results.append({'id': 'readable_text', 'pass': False, 'message': 'Text may be too small; increase font size for readability.'})
    else:
        results.append({'id': 'readable_text', 'pass': False, 'message': 'No text found; add headline or CTA.'})

    # Heuristic: export size risk warning (if any image resolution is large relative to canvas)
    oversized = False
    for e in elements:
        if e.get('type') == 'image' and e.get('width',0) > (canvas.get('width',1000) * 1.5):
            oversized = True
            break
    if oversized:
        results.append({'id': 'image_resolution', 'pass': False, 'message': 'Some images are much larger than canvas — may increase final file size.'})
    else:
        results.append({'id': 'image_resolution', 'pass': True, 'message': 'Image resolutions are reasonable.'})

    return jsonify({'success': True, 'results': results})


@app.route('/suggest', methods=['POST'])
def suggest():
    """
    Return simple suggested layouts/variations based on provided asset list.
    Expects JSON: { assets: [{filename, url, type}], canvas: {width,height} }
    """
    payload = request.get_json() or {}
    assets = payload.get('assets', [])
    canvas = payload.get('canvas', {'width': 1080, 'height': 1080})

    suggestions = []

    # If multiple product images -> propose grid
    product_images = [a for a in assets if a.get('type') == 'product']
    if len(product_images) >= 2:
        suggestions.append({'id': 'grid_2', 'label': 'Two product grid', 'actions': [{'type':'place_grid','cols':2}]})

    # Always offer a hero layout
    suggestions.append({'id': 'hero', 'label': 'Hero image + CTA', 'actions':[{'type':'place_hero'}]})

    # If logo present suggest top-left placement
    logos = [a for a in assets if a.get('type') == 'logo']
    if logos:
        suggestions.append({'id':'logo_top','label':'Logo top-left with product center','actions':[{'type':'place_logo_top_left'}]})

    return jsonify({'success': True, 'suggestions': suggestions})


@app.route('/designs', methods=['GET'])
def list_designs():
    """Return a list of saved designs (metadata)."""
    entries = []
    for fn in sorted(os.listdir(DESIGNS_FOLDER), reverse=True):
        if not fn.endswith('.json'):
            continue
        path = os.path.join(DESIGNS_FOLDER, fn)
        try:
            stat = os.stat(path)
            with open(path, 'r', encoding='utf-8') as f:
                data = json.load(f)
            entries.append({'id': fn.replace('.json',''), 'name': data.get('name','Untitled'), 'created': stat.st_mtime})
        except Exception:
            continue
    return jsonify({'success': True, 'designs': entries})


@app.route('/designs/<design_id>', methods=['GET'])
def get_design(design_id):
    path = os.path.join(DESIGNS_FOLDER, f"{design_id}.json")
    if not os.path.exists(path):
        return jsonify({'success': False, 'message': 'Not found'}), 404
    with open(path, 'r', encoding='utf-8') as f:
        data = json.load(f)
    return jsonify({'success': True, 'design': data})


@app.route('/designs/save', methods=['POST'])
def save_design():
    """Save a design JSON to disk. Expects { name: str, design: {...} }"""
    payload = request.get_json() or {}
    name = payload.get('name', 'Untitled')
    design = payload.get('design')
    if not design:
        return jsonify({'success': False, 'message': 'design is required'}), 400

    import uuid
    design_id = str(uuid.uuid4())
    out_path = os.path.join(DESIGNS_FOLDER, f"{design_id}.json")
    to_write = {'name': name, 'design': design}
    try:
        with open(out_path, 'w', encoding='utf-8') as f:
            json.dump(to_write, f, indent=2)
        return jsonify({'success': True, 'id': design_id})
    except Exception as e:
        return jsonify({'success': False, 'message': str(e)}), 500


@app.route('/designs/<design_id>', methods=['DELETE'])
def delete_design(design_id):
    path = os.path.join(DESIGNS_FOLDER, f"{design_id}.json")
    if not os.path.exists(path):
        return jsonify({'success': False, 'message': 'Not found'}), 404
    try:
        os.remove(path)
        return jsonify({'success': True})
    except Exception as e:
        return jsonify({'success': False, 'message': str(e)}), 500


@app.route("/export", methods=["POST"])
def export_design():
    """
    Receives base64 images for multiple formats and returns a ZIP
    with compressed JPEGs (<500KB if possible).
    Expected JSON:
    {
        "images": {
            "square": "data:image/png;base64,...",
            "landscape": "...",
            "story": "..."
        }
    }
    """
    data = request.get_json()
    images = data.get("images", {})

    if not images:
        return jsonify({"success": False, "message": "No images provided"}), 400

    # Create zip in memory
    import zipfile
    zip_buffer = io.BytesIO()

    with zipfile.ZipFile(zip_buffer, "w", zipfile.ZIP_DEFLATED) as zip_file:
        for fmt_name, data_url in images.items():
            if not data_url:
                continue

            try:
                header, b64data = data_url.split(",", 1)
            except ValueError:
                continue

            binary = base64.b64decode(b64data)
            img = Image.open(io.BytesIO(binary)).convert("RGB")

            # Compress iteratively to <500KB
            file_bytes = io.BytesIO()
            quality = 95
            while quality > 20:
                file_bytes.seek(0)
                file_bytes.truncate()
                img.save(file_bytes, format="JPEG", quality=quality, optimize=True)
                size_kb = file_bytes.tell() / 1024
                if size_kb < 500:
                    break
                quality -= 10

            file_bytes.seek(0)
            filename = f"creative_{fmt_name}.jpg"
            zip_file.writestr(filename, file_bytes.read())

    zip_buffer.seek(0)
    return send_file(
        zip_buffer,
        mimetype="application/zip",
        as_attachment=True,
        download_name="retail_creatives.zip",
    )


if __name__ == "__main__":
    # Debug=True only for development
    app.run(debug=True)
