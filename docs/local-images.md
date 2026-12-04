# Local image testing

This candidate adds local image generation to Assistant. It requires the matching KAI Core candidate exposing the documented `api.runtime.withLocalTask` primitive. Older Core builds show an update-required message before setup or generation.

In Assistant, choose **Create image → Local (testing)**. Choose a model and compute option, then **Download / repair**. The native review shows the download size and folder. Start at **512 × 512**, enter a prompt and choose **Generate locally**. Use **Stop** to cancel, and **Save image** to export the PNG. Seed, steps and 768/1024 square sizes are available for comparisons. Keep the computer awake.

| Model pack | Downloaded weights | Default steps | Licence |
| --- | ---: | ---: | --- |
| FLUX.2 klein 4B Q4 | 5.29 GB | 4 | Apache-2.0 |
| Z-Image Turbo Q4 | 6.52 GB | 8 | Apache-2.0 |

The engine adds about 20–48 MB of download plus extracted libraries. Extra disk space is needed for partial downloads and repairs. **Choose model folder** selects a dedicated `KAI-Local-Image-Models` subfolder. Existing downloads stay in their original folder; changing folders does not move or delete them. Choose the original folder again to reuse them.

Windows x64 offers Vulkan and CPU. Vulkan depends on the graphics device and driver; choose CPU if it cannot start. CPU rendering may take several minutes. The initially reviewed Apple Silicon Metal binary requires **macOS 26+**. Earlier macOS releases and Intel Macs are not enabled in this candidate. These are experimental model/backend choices, not hardware performance guarantees.

Downloads require Local-First or Network mode. Once setup finishes, generation uses installed files and works in Local-Only mode. It performs no credit authorization, remote image request, automatic model download, or fallback to a paid service. Setup verifies the exact engine archive, every native library and each model component against the bundled SHA-256 catalogue. Before downloading large weights, it probes the executable, its CPU libraries and the requested GPU backend. Stop leaves public partial weights available for the next explicit setup attempt.

Local rendering waits for already accepted Core work, temporarily pauses new provider work and unloads Core's chat model to free device memory. Other local requests wait and the provider resumes admission afterward. Stopping or closing Core aborts the owned image process and waits for it to exit before releasing resources. This change adds no image-provider registration, image Earn rewards or image network job protocol.

The latest successful local image and its settings use protected plugin-owned storage when available. Without protected storage they last for the session; use Save image to keep them. Each new successful render replaces the latest local preview, so export images you want to keep. Prompts use a temporary private file instead of process arguments, raw engine logs are not forwarded, and PNG generation metadata is disabled. Temporary render files are removed when the operation settles. Unreadable saved records are preserved. Existing network image recovery remains separate.

## Source and model provenance

The exact engine is [stable-diffusion.cpp master-1187-5fdf590](https://github.com/leejet/stable-diffusion.cpp/releases/tag/master-1187-5fdf590). Its upstream licences remain in the verified runtime folder. Model revisions, download URLs, complete sizes and SHA-256 values are in `plugin/service/local-image-catalog.json`. The two packs use different Qwen3 encoders and VAEs; components must not be mixed.

- [FLUX.2 klein 4B model card](https://huggingface.co/black-forest-labs/FLUX.2-klein-4B), [GGUF diffusion weights](https://huggingface.co/leejet/FLUX.2-klein-4B-GGUF), [Qwen3-4B encoder](https://huggingface.co/unsloth/Qwen3-4B-GGUF), [VAE source](https://huggingface.co/Comfy-Org/flux2-klein-4B).
- [Z-Image Turbo model card](https://huggingface.co/Tongyi-MAI/Z-Image-Turbo), [GGUF diffusion weights](https://huggingface.co/leejet/Z-Image-Turbo-GGUF), [Qwen3-4B-Instruct-2507 encoder](https://huggingface.co/unsloth/Qwen3-4B-Instruct-2507-GGUF), [VAE source](https://huggingface.co/Comfy-Org/z_image_turbo).

## Author checks and release

Run `npm test`, build the plugin-owned runtime, and run the native smoke. `node scripts/local-image-engine-smoke.js` downloads only the pinned engine on supported Windows/Mac runners and checks real process startup, help and CPU backend discovery. Fixture render tests verify routing, argument validation, cancellation, PNG decoding and encrypted persistence; they do not establish GPU compatibility or image quality.

Publish installers and plugins through the existing verified release/signature workflows. Source branches and the author-only unsigned review artifact are not installable releases. No credit-server or other server update is required for this local phase.
