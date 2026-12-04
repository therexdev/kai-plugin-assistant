# KAI Assistant 0.3.5

Completes translation coverage for menus, forms, dialogs, tooltips and changing status text in English, Spanish, Brazilian Portuguese, French and German. Open views follow the language saved in Core Settings, including labels created after the view loads. Drafts, names, code and other user content remain intact. The desktop companion now serves the same catalog, including voice and desktop controls.

Includes readable offline catalogs, reproducible generation, contributor documentation and regression tests for live language changes. Requires Core 0.7.17 or newer.

## Previous release

KAI Assistant 0.3.4

Follows the language saved in Core Settings, including changes to open views. Supports English, Spanish, Brazilian Portuguese, French and German with offline catalogs. Core owns the first-run choice; plugin content and identifiers stay literal. Requires Core 0.7.17 or newer.

## Previous release

KAI Assistant 0.3.3

Restores the robot artwork and gradient **Open KAI** button in the upper-right corner. Buttons throughout Assistant use consistent typography, spacing, focus states and gradients while keeping the existing workspace layout.

Fixes chat streams that stop updating when the model briefly has no output. Cancellation also reaches requests waiting for response headers, and late responses are cleaned up without affecting other work.

Use KAI Core Beta 0.7.9 or later for the matching shared-model queue, preparation and startup responsiveness fixes. Conversations, provider settings and downloaded voices stay in the same plugin data folder.

This release retains the reviewed universal native payload, external publisher signature and cross-platform native companion checks. No live accounts, microphones or user data are used in release tests.
# Image generation candidate

Adds Local (testing) beside the existing Network image option. Download pinned FLUX.2 klein 4B Q4 or Z-Image Turbo Q4 packs and render with Vulkan/CPU on Windows x64 or Metal on Apple Silicon macOS 26+. Local rendering uses no KAI credits, works offline after setup, and provides size/steps/seed, progress, Stop and Save image. The matching Core candidate coordinates the plugin-owned engine with current model work. Source and native fixture checks do not establish physical GPU compatibility; signed release and device testing remain required.

Adds Create image to the chat workspace using FLUX.2 klein 4B through KAI credits. One 1024×1024 image costs 17.5 credits; eligible free allowance is used first, then membership and purchased credits. Saved requests recover the same result after an interrupted connection. Prompts and the last image use protected plugin-owned storage when available.

Requires the matching KAI Core `inference-request` SDK transport and the image-enabled credit service. The source change is not a signed plugin release; existing release signatures remain untouched.
