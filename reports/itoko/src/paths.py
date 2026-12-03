# 置き場所の約束（CLAUDE.md 第 3 節: 既定値に任せず、場所を明記する）
# コード・台本・カット表はこのリポジトリ（worktree）に、重い物（モデル・.blend・描き出し・声・曲）は H に置く。
# D の空きが少ない（2026-12-02 に 14.5 GB）ため。
import os

HEAVY = os.environ.get("ITOKO_HEAVY", r"H:\test\yuri-anime")
VRM_DIR = os.path.join(HEAVY, "assets", "vrm")
BLEND_DIR = os.path.join(HEAVY, "blend")
RENDER_DIR = os.path.join(HEAVY, "render")
VOICE_DIR = os.path.join(HEAVY, "voice")
MUSIC_DIR = os.path.join(HEAVY, "music")
LOG_DIR = os.path.join(HEAVY, "logs")
