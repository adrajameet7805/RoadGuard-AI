# Training Datasets & License Verification Log

Every external dataset was checked prior to use on **2026-12-22**. Any dataset without a verified permissive license, or whose license restricts reuse (e.g. `CC BY-NC-SA 4.0` / `NC-ND` / unverified), is **excluded by default** until confirmed by the project owner.

Target class schema for all prepared datasets: **`{0: "accident"}`** (images with only unmappable classes or empty labels are dropped).

## Dataset Inventory

| # | Name | Source URL | Verified License | Status | Domain & Notes | Class Mapping to `0: accident` | Images Used | Date Checked / Downloaded |
|---|---|---|---|---|---|---|---|---|
| 1 | `cctv-accident` (`tammy/cctv-accident`) | https://universe.roboflow.com/tammy/cctv-accident | **CC BY 4.0** (verified via Roboflow Universe) | **Included (CCTV Priority)** | Real CCTV collisions; prioritized for held-out `test` split | `accident`, `crash`, `collision`, `0` -> `0` | 0 *(awaiting `ROBOFLOW_API_KEY` or manual download)* | Checked 2026-12-22 |
| 2 | `carcrashdetection` (`blue-cisv7/carcrashdetection-nz7ce`) | https://universe.roboflow.com/blue-cisv7/carcrashdetection-nz7ce | **UNVERIFIED** *(not publicly indexed in search; confirm license on Roboflow page)* | **Excluded until verified** | Dashcam / mixed traffic | Pending license verification | 0 *(excluded)* | Checked 2026-12-22 |
| 3 | `Accident detection model hol9j` (`projeto-omcyg/accident-detection-model-hol9j`) | https://universe.roboflow.com/projeto-omcyg/accident-detection-model-hol9j | **UNVERIFIED** *(not publicly indexed in search; confirm license on Roboflow page)* | **Excluded until verified** | Mixed crash imagery | Pending license verification | 0 *(excluded)* | Checked 2026-12-22 |
| 4 | `Accident detection model` (`snegha/accident-detection-model-ndiln`) | https://universe.roboflow.com/snegha/accident-detection-model-ndiln | **UNVERIFIED** | **Excluded** | Roboflow project without verified license | Excluded | 0 *(excluded)* | Checked 2026-12-22 |
| 5 | `ACCIDENT benchmark` (`picekl/accident`) | https://www.kaggle.com/datasets/picekl/accident | **CC BY-NC-SA 4.0** (NonCommercial-ShareAlike; verified via Kaggle) | **Excluded by default (`NC-SA` restriction)** | CCTV video clips; requires frame extraction + manual bounding-box annotation. Keep excluded for permissive builds or include manually only for non-commercial academic research. | Requires manual labeling (`accident` -> `0`) | 0 *(excluded)* | Checked 2026-12-22 |
| 6 | `AccidentDetection-9k` | https://data.mendeley.com/datasets/4x5my8gbcs/2 | **CC BY 4.0** (verified via Mendeley Data) | **Included** | YOLO-format collision frames | `accident`, `Accident`, `crash`, `car_accident`, `0` -> `0` | 0 *(awaiting manual download)* | Checked 2026-12-22 |
| 7 | `Synthetic accident videos` (`mehwishtahir722/synthetic-dataset-for-accident-detection`) | https://www.kaggle.com/datasets/mehwishtahir722/synthetic-dataset-for-accident-detection | **Unspecified on Kaggle** *(related academic releases use `CC BY-NC-ND 4.0`)* | **Smoke-Test Only (Never used for metrics)** | Synthetic footage; strictly excluded from training & reported evaluation metrics | Smoke-test only (`accident` -> `0`) | 0 *(local synthetic generator used for CI smoke test)* | Checked 2026-12-22 |

---

## Attribution Text (Required for CC BY 4.0 Datasets)

If you distribute trained weights or derivative outputs built using datasets 1 or 6, retain the following credits:

1. **cctv-accident**: `tammy`, *"cctv-accident Dataset"*, Roboflow Universe (https://universe.roboflow.com/tammy/cctv-accident), licensed under **CC BY 4.0** (https://creativecommons.org/licenses/by/4.0/).
2. **AccidentDetection-9k**: Mendeley Data Record `4x5my8gbcs/2` (https://data.mendeley.com/datasets/4x5my8gbcs/2), licensed under **CC BY 4.0** (https://creativecommons.org/licenses/by/4.0/).
3. *(If used for non-commercial academic experiments only)* **ACCIDENT benchmark**: `picekl`, *"ACCIDENT Dataset"*, Kaggle (https://www.kaggle.com/datasets/picekl/accident), licensed under **CC BY-NC-SA 4.0** (https://creativecommons.org/licenses/by-nc-sa/4.0/).
