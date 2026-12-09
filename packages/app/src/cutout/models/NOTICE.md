# Cutout models

All run in the browser through ONNX Runtime Web (MIT).

| File | Model | Licence | Where from |
| --- | --- | --- | --- |
| `u2netp.onnx` (bundled) | U²-Net-P, Xuebin Qin et al. | Apache-2.0 | rembg release `v0.0.0`, SHA-256 `309c8469258dda742793dce0ebea8e6dd393174f89934733ecc8b14c76f4ddd8` |
| `apps/web/public/models/silueta.onnx` | Silueta, a compact U²-Net (Kikedao) | MIT | rembg release `v0.0.0`, unchanged |
| `apps/web/public/models/isnet-general.onnx` | IS-Net general use (DIS, Xuebin Qin et al.) | Apache-2.0 | rembg release `isnet-general-use.onnx`, converted to 8-bit weights with ONNX Runtime's dynamic quantisation to cut the download from 179 MB to 46 MB; its output matched the original at 99.7% overlap on the test picture |
| `apps/web/public/models/isnet-anime.onnx` | IS-Net anime (SkyTNT anime-segmentation) | Apache-2.0 | rembg release `isnet-anime.onnx`, converted the same way, 44 MB, 99.7% overlap |

Avoided on purpose: RMBG-1.4 (non-commercial licence) and `@imgly/background-removal` (AGPL-3.0).
