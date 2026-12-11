#!/usr/bin/env python3
"""Rebuild the gallery's standalone 8-HU blockout with installed img2threejs v2.0.1.

Usage: python3 forge/build_baseline.py [--skill-root PATH]
Python standard library only. No source image, external service, or skill activation.
"""

import argparse
from collections import Counter
from copy import deepcopy
import json
import os
from pathlib import Path
import re
import subprocess
import sys
from tempfile import TemporaryDirectory


HERE = Path(__file__).resolve().parent
VERSION = "2.0.1"
REVISION = "0c0c49bc168e648dbaf9c8c080474de0b3a941b6"
TEMPLATE = "forge/stage2_spec/new_sculpt_spec.py"
CANON = "forge/stage2_spec/humanoid_proportions.py"
VALIDATOR = "forge/stage2_spec/validate_sculpt_spec.py"
GENERATOR = "forge/stage3_build/generate_threejs_factory.py"


def write_json(path, payload):
    path.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def invoke(root, script, *args):
    return subprocess.run(
        [sys.executable, str(root / script), *map(str, args)],
        cwd=root, check=False, text=True, capture_output=True,
        env={**os.environ, "PYTHONDONTWRITEBYTECODE": "1"},
    )


def rgba(color, alpha=1):
    return "rgba({}, {}, {}, {})".format(*(int(color[i:i + 2], 16) for i in (1, 3, 5)), alpha)


def author_spec(spec, canon):
    assessment = spec["preSpecAssessment"]
    assessment["anatomy"] = canon
    assessment["objectClass"].update(
        primaryType="adult humanoid proportion study",
        formLanguage=["bilateral ellipsoids", "tapered axial segments", "separate concave eye surfaces"],
        structureKind=["pelvis-rooted articulated component hierarchy", "paired limb chains"],
        motionPotential=["static A-pose; stored joint pivots are not animation evidence"],
        materialFamilies=["matte skin and hair", "woven shirt", "matte trousers and shoes"],
        notes="Classification from the authored upstream template, not from an observed person.",
    )
    counts = Counter(part["level"] for part in spec["componentTree"])
    assessment["complexity"].update(
        tier="complex",
        scores=dict(silhouetteComplexity=2, componentCount=3, hierarchyDepth=3,
                    repetitionDensity=2, materialLayerCount=2, localDetailDensity=2,
                    occlusionRisk=0, actionReadinessNeed=0),
        estimatedCounts=dict(macroComponents=counts["macro"], mesoComponents=counts["meso"],
                             microFeatureGroups=5, materialLayers=7, repetitionSystems=2),
        reasoning=["Separate torso, pelvis, face, mirror-paired limbs and nested phalanges, not a single fused sculpture.",
                   "Image occlusion and action-readiness are not assessed for this static authoring route."],
    )
    assessment["specDepthDecision"].update(
        requiredDepth="complex", minimumComponentLevels=["macro", "meso", "micro"],
        needsRepetitionSystems=True, needsMaterialLocalOverrides=True, needsActionReadyHierarchy=False,
        rationale="Separate canonical masses, silhouette-bearing appendages, and landmark features; no action deliverable.",
    )
    details = [
        ("hair-mass", "contour", "hair", "A distinct cap reads above the bare cranial surface."),
        ("helix-l", "contour", "ear-l", "Left lateral ear silhouette with a flattened helix."),
        ("helix-r", "contour", "ear-r", "Right lateral ear silhouette with a flattened helix."),
        ("orbit-l", "groove", "eye-cavity-l", "Left orbital concavity uses an upstream SDF subtraction."),
        ("orbit-r", "groove", "eye-cavity-r", "Right orbital concavity uses an upstream SDF subtraction."),
        ("shirt-hem", "contour", "shirt/lower-uv-value", "Lower shirt UV band has a restrained value change."),
    ]
    components = {part["id"]: part for part in spec["componentTree"]}
    for detail, _, owner, description in details[:5]:
        components[owner]["localFeatures"].append({"id": detail, "description": description})
    assessment["detailInventory"].update(
        scanMethod="authored-component-zones", targetMinDetails=len(details),
        note="Inventory enumerates designed scaffold features; no photo was scanned.",
        details=[{"id": detail, "kind": kind, "description": description,
                  "mapsTo": {"ref": owner if "/" in owner else f"{owner}/{detail}"}}
                 for detail, kind, owner, description in details],
    )
    assessment["unknownsToResolveBeforeImplementation"] = []
    components["root"]["topologyRationale"] = "Origin proxy for the parent-local assembly; not visible anatomy."
    components["hair"]["standProud"] = {"againstComponentId": "head", "clearance": 0.001, "maxPush": 0.16}

    # Keep the upstream palette and scalar responses. The smooth surfaces are the authored
    # blockout finish, not a claim that a real person's corresponding surfaces have no texture.
    classes = dict(hidden="unknown", skin="skin", hair="unknown", shirt="fabric", pants="fabric",
                   shoes="rubber", eye="unknown", lips="skin")
    spec["materials"] = [material for material in spec["materials"] if material["id"] != "base"]
    materials = {material["id"]: material for material in spec["materials"]}
    for key, material in materials.items():
        material["name"] = key.title()
        material["notes"] = "Upstream template palette; no sampled albedo or recovered PBR values."
        material["shaderNotes"] = ["Designed blockout response under neutral light."]
        if key == "shirt":
            material.update(
                textureResolution=256,
                textureProjection={"mode": "uv", "repeat": [1, 1], "anisotropy": 2,
                                   "texelDensityIntent": "One fabric value gradient per surface."},
                surfaceFrequencyBands=[{"id": "meso", "frequency": 18, "amplitude": 0.08},
                                       {"id": "micro", "frequency": 40, "amplitude": 0.015}],
                normal={"pattern": "independent-procedural-height", "strength": 0.09},
                ambientOcclusion={"cavityStrength": 0.11},
                colorGradient={"type": "linear", "axis": [0, 1], "stops": [
                    {"offset": 0, "color": rgba("#454454")},
                    {"offset": 0.5, "color": rgba("#333343")},
                    {"offset": 1, "color": rgba(material["baseColor"])},
                ]},
                localOverrides=[{"id": "lower-uv-value", "region": "lower garment UV band",
                                 "implementation": "colorGradient along V", "source": "gallery design"}],
            )
        else:
            for field in ("normal", "bump", "displacement", "surfaceFrequencyBands", "textureProjection",
                          "textureResolution", "ambientOcclusion"):
                material.pop(field, None)
            material["textureless"] = {"declared": True, "evidence": [
                f"Authored full-object blockout: {key} uses a single smooth surface swatch; no image was supplied.",
            ]}
    for part in components.values():
        key = part["material"]
        material = materials[key]
        alpha = 0 if key == "hidden" else 1
        part["colorMaterialRecipe"] = {
            "source": "authored upstream swatch", "evidenceRefs": ["full-object"],
            "dominantAlbedo": rgba(material["baseColor"], alpha),
            "secondaryAlbedo": rgba(material["albedo"]["secondary"][0], alpha),
            "materialClass": classes[key],
            "materialClassConfidence": 0 if classes[key] == "unknown" else 1,
        }
    for side in ("l", "r"):
        # These are already individually authored nested meshes, not extra instancing requests.
        digit_ids = [part_id for part_id in components
                     if part_id.startswith(tuple(f"{finger}-{side}-" for finger in
                                                 ("thumb", "index", "middle", "ring", "little")))]
        spec["repetitionSystems"].append(dict(id=f"phalanges-{side}", parent=f"hand-{side}", level="micro",
                                              elementComponentIds=digit_ids, count=len(digit_ids),
                                              placement="Five nested chains of three segments."))

    passes = spec["buildPasses"]
    passes.insert(1, dict(id="structural-pass", goal="Inspect parent-local hierarchy and joint contact.",
                          componentRefs=list(components),
                          acceptance=["Mirrored chains meet at their declared joints; no detached appendages."]))
    acceptance = {
        "blockout": "Cranium, torso, hips, arm gaps and leg split are readable from multiple angles.",
        "proportion-lock": "Compare modeled proportions against 8-HU canon and disclose deviations.",
        "feature-placement": "Check bilateral landmark placement and orbital surface clearance.",
        "material-pass": "Distinguish matte skin, woven garment and shoes without claiming reference fidelity.",
        "lighting-pass": "Evaluate front and side form under neutral key, fill, rim and contact shadow.",
        "interaction-pass": "Audit static attachment pivots; no animation deliverable.",
        "optimization-pass": "Measure mesh, triangle and texture budget on the generated blockout.",
    }
    for stage in passes:
        if stage["id"] in acceptance:
            stage["goal"] = acceptance[stage["id"]]
            stage["acceptance"] = [stage["goal"]]
    for target in spec["featureReviewTargets"]:
        if target["id"] == "outfit-and-palette":
            target.update(name="Neutral outfit and palette", componentRefs=["chest", "pelvis", "foot-l", "foot-r"])
    order = [stage["id"] for stage in passes]
    spec["sculptPipeline"].update(passOrder=order, currentPass="blockout", completedPasses=[],
                                  blockedReason="Visual acceptance was not attempted; later passes remain locked.",
                                  nextRequiredEvidence=["No source image exists for reference comparison."])
    spec["selfCorrectLoop"].update(reviewAfterPasses=order)
    spec["selfCorrectLoop"]["visualAcceptance"]["scoringRule"] = (
        "Reference-pair scoring was not performed and there is no source image. No pass was reviewed or credited.")
    spec["referenceCamera"] = {"solved": False, "note": "Not applicable: there is no source image."}
    spec["viewEvidence"] = [{"id": "full-object", "view": "authored shared coordinate frame", "observations": [
        "Design provenance only: the v2.0.1 built-in character component tree, bind layout and 8-HU canon.",
        "No image, landmark extraction, scored visual evidence, or individual likeness.",
    ]}]
    spec["coordinateFrame"] = dict(front="+Z", up="+Y", scaleReference="User-facing wrapper sets sole Y=0; crown Y=3.4.")
    spec["silhouette"] = dict(boundingShape="upright figure, lowered A-pose", symmetry="mostly sagittal",
                             dominantCurves=["ellipsoidal cranium", "rounded pelvis", "tapered limbs"],
                             negativeSpaces=["paired arm/torso gaps", "inter-leg gap"],
                             landmarks=["skull crown", "hip pivot", "knee pivot", "shoe sole"])
    spec["proceduralStrategy"] = ["Use only the built-in character template and canonical anatomy.",
                                  "Run the strict generator for the currently unlocked blockout only.",
                                  "Frame the model in gallery coordinates without reauthoring local transforms."]
    spec["qualityContract"].update(
        qualityBar="reference-free canonical character blockout",
        definitionOfDone=["Emit a strict, unreviewed blockout; retain provenance and deferred visual gates."],
        minimumSpecDepth=dict(macroComponents=5, mesoComponents=10, microFeatureGroups=5,
                              materialLayers=7, repetitionSystems=2, reviewViewpoints=3),
        visualDeltaChecks=["Authored head-unit, shoulder spacing, pelvis mass and silhouette from multiple angles."],
    )
    for group, criteria in zip(spec["qualityContract"]["featureGroups"], (
        "Review basic silhouette, major masses and negative spaces against the canon and template.",
        "Retain the pelvis-rooted hierarchy and named joint chains.",
        "Check attachment endpoints, gaps and embed depth before advancing structure.",
        "Keep distinct palette zones and a localized fabric response; no image-derived PBR claim.",
        "Plan neutral and grazing light angles; no lighting is inferred from a photograph.",
    ), strict=True):
        group.update(qualityCriteria=[criteria], failureModes=["The authored baseline check remains unverified."])
    spec["qualityTargets"].update(mustMatch=["upstream blockout geometry and named proportion sources"],
                                  niceToHave=["legible material boundaries under neutral light"],
                                  reviewViewpoints=["front", "three-quarter", "side"])
    spec["lookDevTargets"].update(
        qualityPriority="balanced",
        materialPass={"scope": "Authored swatches and one low-resolution procedural fabric response; no reference PBR."},
        screenshotReview=["Review form in neutral front, three-quarter, side views; not a source-image comparison."],
    )
    # Upstream calls this field lightingFromPhoto. These are future, designed review intentions.
    spec["lightingFromPhoto"] = [
        "Authored neutral key at upper front-left, large soft footprint; no photo source.",
        "Low cool fill from front-right preserves the arm/torso gaps.",
        "Rear rim against a neutral background; ACES tone mapping at unit exposure and a soft sole contact shadow.",
    ]
    spec["performanceBudget"].update(qualityPriority="balanced", targetTriangles=25000, maxDrawCalls=64,
                                     textureSize=256, optimizationPolicy="Mobile budget target, not a measured result.")
    spec["lodPlan"] = [{"tier": "single", "distance": 0, "strategy": "One fixed blockout; no runtime LOD switching."}]
    spec["assumptions"] = ["Reference-free fictional adult silhouette; no identity target."]
    spec["risks"] = ["Template ratios outside its torso, legs, shoulder and hip sizing inputs are not directly consumed.",
                     "Canon head units describe authoring inputs, not a claim of a measured exact 8-HU mesh."]
    spec["approximationNotes"] = [
        "Reference-free 8-HU canon; no source image, likeness, external provider, or activated reference workflow.",
        "Template width inputs are HU: shoulder 0.25 H becomes 2 HU and hip 0.1875 H becomes 1.5 HU.",
        "Strict factory emission is not a reviewed blockout or a completed pipeline, rig, or animation deliverable.",
    ]
    spec["baselineProvenance"] = {
        "skill": "img2threejs", "version": VERSION, "releaseTag": f"v{VERSION}", "revision": REVISION,
        "template": f"{TEMPLATE} Anatomy --character (no accessories)",
        "anatomy": f"{CANON}: derive_anatomy(8)",
        "validation": f"{VALIDATOR} --strict-quality", "generation": f"{GENERATOR} --pass-id blockout",
        "route": "standalone built-in character", "scope": "unreviewed blockout", "sourceImage": None,
        "skillActivationClaimed": False, "visualPassesClaimed": [], "animationClaimed": False,
    }
    return spec


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--skill-root", type=Path, default=Path.home() / ".omp/agent/skills/img2threejs")
    args = parser.parse_args()
    root = args.skill_root.expanduser().resolve()
    if f"version: {VERSION}" not in (root / "SKILL.md").read_text(encoding="utf-8").splitlines()[:10]:
        parser.error(f"expected img2threejs skill v{VERSION} at {root}")
    if (root / ".git").exists():
        revision = subprocess.check_output(["git", "-C", root, "rev-parse", "HEAD"], text=True).strip()
        if revision != REVISION:
            parser.error(f"expected upstream checkout {REVISION}, got {revision}")

    with TemporaryDirectory(prefix="img2threejs-baseline-") as temporary:
        work = Path(temporary)
        starter = work / "starter.json"
        result = invoke(root, TEMPLATE, "Anatomy", "--character", "--out", starter)
        if result.returncode:
            sys.exit(result.stdout + result.stderr)

        # Feed a unit-adapted copy into the upstream template while preserving the official
        # canon-table result verbatim for readers and for the anatomy validator.
        sys.dont_write_bytecode = True
        sys.path.insert(0, str((root / CANON).parent))
        from humanoid_proportions import derive_anatomy
        from new_sculpt_spec import apply_character_template

        canon = derive_anatomy(8)
        template_anatomy = deepcopy(canon)
        for width in ("shoulderWidth", "hipWidth"):
            template_anatomy["proportions"][width] /= canon["proportions"]["headHeightFraction"]
        spec = json.loads(starter.read_text(encoding="utf-8"))
        apply_character_template(spec, template_anatomy, include_accessories=False)
        authored = work / "anatomy.json"
        write_json(authored, author_spec(spec, canon))

        standard = invoke(root, VALIDATOR, authored, "--json")
        strict = invoke(root, VALIDATOR, authored, "--strict-quality", "--json")
        raw = work / "anatomy.generated.ts"
        blocked = work / "blockout-blocked.json"
        emission = invoke(root, GENERATOR, authored, "--out", raw, "--pass-id", "blockout", "--blocked-report", blocked)
        if standard.returncode or strict.returncode or emission.returncode:
            if blocked.is_file():
                report = json.loads(blocked.read_text(encoding="utf-8"))
                report["artifact"] = "authored anatomy.json"
                write_json(HERE / blocked.name, report)
            sys.exit(standard.stdout + standard.stderr + strict.stdout + strict.stderr + emission.stdout + emission.stderr)

        # The scene owns view/lighting. Strip the unrelated upstream camera/composer/control
        # exports and their addon imports, retaining the complete strict model body.
        source = raw.read_text(encoding="utf-8")
        model, marker, _ = source.partition("\nexport function createAnatomyLookDevLights(")
        if not marker or "export function createAnatomyModel(" not in model:
            sys.exit("Unexpected upstream factory layout; no gallery files written.")
        model = re.sub(r"^import .* from 'three/examples/jsm/[^']+';\n", "", model, flags=re.MULTILINE)
        header = ("// SPDX-License-Identifier: Apache-2.0\n"
                  f"// Strict img2threejs v{VERSION} {REVISION} blockout; rebuild with build_baseline.py.\n"
                  "// Unused upstream look-dev exports and their addon imports were removed.\n")
        (HERE / raw.name).write_text(header + model.rstrip() + "\n", encoding="utf-8")
        (HERE / authored.name).write_bytes(authored.read_bytes())
        (HERE / "LICENSE.img2threejs").write_bytes((root / "LICENSE").read_bytes())
        write_json(HERE / "baseline-validation.json", {
            "validation": json.loads(standard.stdout), "strictQuality": json.loads(strict.stdout),
            "generator": {"requestedPass": "blockout", "emitted": True, "visualReview": False},
        })
        (HERE / blocked.name).unlink(missing_ok=True)
        print("Validated anatomy.json; strict CLI blockout emitted. No visual pass credited.")


if __name__ == "__main__":
    main()
