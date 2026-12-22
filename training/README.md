# RoadGuard AI — Custom Accident Detector Training Pipeline

Self-contained YOLO training & evaluation workflow strictly isolated inside `training/`.  
Target schema: single class **`{0: "accident"}`** for optional dual-detector fusion (`ROADGUARD_FLAG_DUAL_DETECTOR=true` in the main app).

---

## 1. Environment & Free Cloud GPU Setup

> **CPU warning:** Training YOLOv8 on a laptop CPU is very slow (hours per epoch on thousands of images). Always use free **Google Colab (T4 GPU)** or **Kaggle Notebooks (P100/T4)** via `colab_train.ipynb`, and reserve CPU runs for `smoke_test.py` and inference.

Minimal dependencies on Colab / Kaggle or training environment:
```bash
pip install ultralytics pyyaml pillow numpy opencv-python-headless
```

Never hardcode or commit API keys. Set keys via environment variables only:
```bash
export ROBOFLOW_API_KEY="your_free_roboflow_key"
# For Kaggle CLI: place your token at ~/.kaggle/kaggle.json (chmod 600)
```

---

## 2. Downloading Raw Datasets

Run `download_datasets.py` (uses `ROBOFLOW_API_KEY` from env if present, or prints exact manual steps):
```bash
cd training
python download_datasets.py
```

If automatic download is unavailable offline, download approved `CC BY 4.0` datasets manually and extract them into:
- `training/data/raw/cctv_accident/` *(from https://universe.roboflow.com/tammy/cctv-accident in YOLOv8 format)*
- `training/data/raw/accidentdetection_9k/` *(from https://data.mendeley.com/datasets/4x5my8gbcs/2)*

See [DATASETS.md](./DATASETS.md) for license status and required CC BY 4.0 attributions. Datasets with unverified or restrictive licenses remain excluded unless verified.

### Frame Extraction & Bounding-Box Labeling Guide (For Video Clips)
1. Extract 1–2 frames/second from CCTV video clips into `images/`:
   ```bash
   python download_datasets.py --extract-frames path/to/video.mp4 --out-dir data/raw/custom_cctv/images --fps 2
   ```
2. Annotate bounding boxes around colliding/crashed vehicles using free **CVAT** (https://www.cvat.ai) or **Label Studio** (`pip install label-studio`), export in **YOLO 1.1** format (`class_id x_center y_center width height` normalized to `0..1`, class `0` = `accident`), and place `.txt` labels beside `images/`.

---

## 3. Leakage-Free Dataset Preparation & Overlap Check

Roboflow and public exports often contain augmented copies across original splits. **`prepare_dataset.py` discards all upstream splits**, pools only approved datasets, removes exact SHA-256 duplicates and near-duplicate augmented variants via 64-bit perceptual dHash, keeps all frames from the same source video/scene together, prioritizes CCTV images into the held-out test set, and writes `train` / `val` / `test` with fixed seed `42`:

```bash
python prepare_dataset.py --config config.yaml --raw-dir data/raw --out-dir data/prepared
python check_no_overlap.py --prepared-dir data/prepared
```
`check_no_overlap.py` exits with code **1** if any exact duplicate, near-duplicate, or same-scene frame crosses between `train`, `val`, and `test`.

---

## 4. Training & Held-Out Test Evaluation

```bash
# Train (auto-detects GPU / MPS / CPU, refuses to run if overlap check fails)
python train.py --config config.yaml --prepared-dir data/prepared --export-path ../data/models/accident_best.pt

# Evaluate strictly on held-out TEST split and emit backend evaluate.py-compatible JSON
python evaluate_model.py --prepared-dir data/prepared --weights runs/train/weights/best.pt --output ../data/evaluation/latest.json
```

### App Drop-In Path (Dual-Detector Fusion)
Place the trained `best.pt` weights at:
- **`data/models/accident_best.pt`** *(default path checked by `backend/app/detection/dual.py`)*, **or**
- Set `ROADGUARD_FINETUNED_MODEL_PATH=/path/to/best.pt` along with `ROADGUARD_FLAG_DUAL_DETECTOR=true`.

---

## 5. Offline CPU Smoke Test

To verify the entire pipeline end-to-end on a CPU without external downloads:
```bash
python smoke_test.py
```

---

## 6. Limitations (Honest Scope)

- **Domain shift:** Public Roboflow/Mendeley datasets are dominated by North American, European, or East Asian dashcams and highways. Indian urban CCTV exhibits different vehicle mixes (auto-rickshaws, two-wheelers, dense mixed lanes), camera angles, lighting, and occlusion patterns — accuracy on local CCTV cannot be assumed without local fine-tuning.
- **Small dataset & internet-image bias:** Many public crash images depict severe post-crash wreckage or staged web stills rather than subtle pre-impact CCTV moments at night or in rain.
- **Class imbalance:** Real CCTV streams contain >99.9% normal frames vs rare accident events; static precision/recall on balanced image folders overstates real-world false-alarm rate, which is why the app keeps multi-signal persistence rules and human confirmation enabled.
- **No real-world accuracy guarantee:** Metrics apply strictly to the held-out `test` split under the conditions documented in `latest.json`.
- **CPU training impracticality:** Train only on free Colab/Kaggle GPUs (`colab_train.ipynb`), using CPU solely for inference and `smoke_test.py`.
