#!/usr/bin/env python3
"""Build the four original blockouts with the pinned upstream img2threejs skill."""

from copy import deepcopy
import json
import math
from pathlib import Path
import subprocess
import sys

OUTPUT = Path(__file__).resolve().parent
GALLERY = OUTPUT.parent

# positions and full dimensions are in object-space units (+Y up, artwork faces +Z).
# Lathe rings use unit-space (radius, elevation) and are scaled by the component dimensions.
OBJECTS = {
    'lamp': {
        'form': 'hard-surface', 'structure': 'articulated assembly', 'motion': 'hinged head',
        'palette': {'graphite': ('#393A3C', .49, .45), 'enamel': ('#CA503B', .29, .20),
                    'reflector': ('#F1CE99', .46, .06)},
        'parts': [
            ('base', 'cylinder', 'graphite', (0,.12,0), (1.54,.24,1.40)),
            ('base-cap', 'cylinder', 'graphite', (0,.255,0), (1.39,.09,1.27)),
            ('knuckle', 'sphere', 'graphite', (-.36,.41,0), (.35,.35,.34)),
            ('lower-pair', 'box', 'enamel', (-.56,1.00,0), (.20,1.36,.26), (0,0,17)),
            ('elbow', 'cylinder', 'graphite', (-.76,1.61,0), (.37,.39,.37), (90,0,0)),
            ('upper-pair', 'box', 'enamel', (-.25,2.04,0), (.20,1.34,.24), (0,0,-50)),
            ('shade', 'lathe', 'enamel', (.60,2.34,.19), (1.33,.78,1.25), (0,0,15),
             ((.47,-.48),(.50,-.43),(.48,-.22),(.41,.02),(.29,.31),(.14,.48),(0,.5))),
            ('diffuser', 'ellipsoid', 'reflector', (.71,2.03,.24), (.99,.12,.87), (0,0,15)),
        ],
        'criteria': ['Two diagonals turn at a visible elbow without closing the gap through the arm.',
                     'The low stepped circular base is wider than its rise.',
                     'The oversize vermilion shade ends in a light underside.'],
        'details': {'base': ['Dark primary plinth', 'Broad circular footprint'], 'base-cap': ['Upper step at rim'],
                    'knuckle': ['Rounded lower joint'], 'lower-pair': ['Lower diagonal'], 'elbow': ['Circular elbow cap'],
                    'upper-pair': ['Reverse upper diagonal'], 'shade': ['Flared shade rim', 'Taper at shade crown'],
                    'diffuser': ['Light reflector underside']},
    },
    'succulent': {
        'form': 'botanical-like', 'structure': 'layered radial rosette', 'motion': 'static prop',
        'palette': {'clay': ('#B36B51', .76, .02), 'soil': ('#554138', .92, .00),
                    'outer': ('#6D9C81', .49, .02), 'inner': ('#ABC9A4', .55, .00)},
        'parts': [
            ('pot', 'lathe', 'clay', (0,.49,0), (2.33,.98,2.15), (),
             ((0,-.5),(.40,-.5),(.44,-.40),(.49,.38),(.50,.50),(.45,.50),(.45,.32)), 8),
            ('rim', 'lathe', 'clay', (0,.94,0), (2.40,.18,2.20), (),
             ((.43,-.5),(.49,-.5),(.5,.25),(.49,.5),(.43,.5),(.43,-.5)), 8),
            ('growing-medium', 'cylinder', 'soil', (0,.98,0), (1.9,.05,1.7)),
            ('bud', 'ellipsoid', 'inner', (-.38,1.73,-.06), (.30,.50,.30)),
        ],
        'criteria': ['A low octagonal terracotta vessel anchors the silhouette.',
                     'A dominant left rosette overlaps two smaller rosettes on the right.',
                     'Outer leaves sweep sideways; central leaves point up.'],
        'details': {'pot': ['Broad terracotta wall', 'Narrower lower foot', 'Sloping vessel flank'],
                    'rim': ['Upper terracotta rim'], 'growing-medium': ['Dark growing medium'],
                    'bud': ['Upright inner bud', 'Light core'], 'main-outer-leaf-0': ['Broad outer leaf', 'Low tip profile'],
                    'main-inner-leaf-0': ['Steep inner leaf']},
    },
    'lighthouse': {
        'form': 'architectural', 'structure': 'tapered tower on a layered rock plinth', 'motion': 'static prop',
        'palette': {'basalt': ('#455366', .85, .02), 'plaster': ('#E7DFCA', .64, .02),
                    'coral': ('#BA5645', .55, .04), 'lantern': ('#579796', .31, .10), 'roof': ('#345459', .43, .38)},
        'parts': [
            ('islet', 'ellipsoid', 'basalt', (0,.25,0), (2.85,.55,2.07)),
            ('rock-ledge', 'ellipsoid', 'basalt', (.12,.43,-.02), (2.30,.46,1.68)),
            ('plaster-foot', 'lathe', 'plaster', (0,.62,0), (1.02,.20,1.02), (), ((0,-.5),(.5,-.5),(.48,.5),(0,.5))),
            ('coral-lower', 'lathe', 'coral', (0,.88,0), (.98,.34,.98), (), ((0,-.5),(.5,-.5),(.47,.5),(0,.5))),
            ('plaster-mid', 'lathe', 'plaster', (0,1.25,0), (.92,.41,.92), (), ((0,-.5),(.5,-.5),(.47,.5),(0,.5))),
            ('coral-upper', 'lathe', 'coral', (0,1.66,0), (.865,.43,.865), (), ((0,-.5),(.50,-.5),(.46,.5),(0,.5))),
            ('plaster-upper', 'lathe', 'plaster', (0,2.05,0), (.80,.39,.80), (), ((0,-.5),(.5,-.5),(.46,.5),(0,.5))),
            ('observation-ring', 'cylinder', 'roof', (0,2.29,0), (1.24,.15,1.24)),
            ('lantern-drum', 'cylinder', 'lantern', (0,2.65,0), (.76,.60,.76)),
            ('roof-cap', 'lathe', 'roof', (0,3.12,0), (1.03,.48,1.03), (),
             ((0,-.5),(.5,-.5),(.48,-.34),(.36,-.20),(.20,.15),(.10,.43),(0,.5))),
            ('finial', 'sphere', 'roof', (0,3.38,0), (.12,.12,.12)),
        ],
        'criteria': ['A single tapering red and ivory tower rises above the low rock shelves.',
                     'The gallery disk projects beyond both tower and lantern.',
                     'The short teal lantern is capped by a broad conical roof.'],
        'details': {'islet': ['Rock foundation extends under the full tower'], 'rock-ledge': ['Second offset ledge'],
                    'plaster-mid': ['Ivory shaft', 'Inward taper'], 'coral-upper': ['Upper red belt'],
                    'coral-lower': ['Lower red belt'],
                    'plaster-upper': ['Narrow transition neck'], 'observation-ring': ['Projecting deck lip'],
                    'lantern-drum': ['Glazed turquoise drum'], 'roof-cap': ['Overhanging conical cap'],
                    'finial': ['Roof finial silhouette']},
    },
    'robot': {
        'form': 'mechanical', 'structure': 'articulated toy assembly', 'motion': 'hinged head and arms',
        'palette': {'enamel': ('#D49A38', .42, .16), 'navy': ('#2F4656', .53, .23),
                    'mint': ('#92CBB4', .40, .07), 'coral': ('#CC674E', .53, .06)},
        'parts': [
            ('chassis', 'box', 'enamel', (0,1.35,0), (1.28,1.00,.81)),
            ('neck', 'cylinder', 'navy', (0,1.90,0), (.42,.23,.42)),
            ('head-shell', 'box', 'enamel', (0,2.35,.025), (1.59,.88,.86)),
            ('visor', 'box', 'navy', (0,2.36,.435), (1.35,.67,.14)),
            ('antenna-mast', 'cylinder', 'navy', (.17,2.94,.0), (.11,.33,.11)),
            ('antenna-tip', 'sphere', 'coral', (.17,3.13,0), (.20,.20,.20)),
            ('left-lens', 'cylinder', 'mint', (-.31,2.42,.53), (.30,.105,.30), (90,0,0)),
            ('right-lens', 'cylinder', 'mint', (.31,2.42,.53), (.30,.105,.30), (90,0,0)),
            ('instrument-panel', 'box', 'navy', (0,1.38,.42), (.72,.42,.10)),
            ('left-drive', 'capsule', 'enamel', (-.87,1.32,0), (.36,.67,.36), (0,0,-13)),
            ('right-drive', 'capsule', 'enamel', (.87,1.32,0), (.36,.67,.36), (0,0,13)),
            ('left-leg', 'box', 'navy', (-.40,.55,.02), (.30,.65,.36)),
            ('right-leg', 'box', 'navy', (.40,.55,.02), (.30,.65,.36)),
            ('left-boot', 'box', 'enamel', (-.40,.16,.15), (.54,.32,.69)),
            ('right-boot', 'box', 'enamel', (.40,.16,.15), (.54,.32,.69)),
        ],
        'criteria': ['The box torso and oversized visor are separated by a short exposed neck.',
                     'Twin circular mint lens disks sit on the navy face.',
                     'Two squat boots and a projecting antenna keep the toy silhouette.'],
        'details': {'chassis': ['Mustard enamel front'], 'neck': ['Spacer below visor'], 'visor': ['Navy face casing'],
                    'antenna-mast': ['Short mast above head'], 'antenna-tip': ['Ball at aerial tip'],
                    'left-lens': ['Round mint disk'], 'right-lens': ['Mirrored round mint disk'],
                    'instrument-panel': ['Front panel inset tone'], 'left-drive': ['Bulging left side drive'],
                    'right-boot': ['Wide lower foot']},
    },
}


def rosette_parts():
    for crown, cx, cz, scale in (('main', -.38, -.06, 1.0), ('rear', .48, -.33, .59), ('front', .55, .37, .45)):
        for name, count, radius, height, length, tilt, phase in (
            ('outer', 9, .59, .30, 1.01, 62, 0),
            ('inner', 6, .31, .59, .86, 38, 24),
        ):
            for i in range(count):
                angle = math.radians(phase + i * 360 / count)
                yield (f'{crown}-{name}-leaf-{i}', 'ellipsoid', name,
                       (round(cx+scale*radius*math.sin(angle), 5), 1.01+scale*height,
                        round(cz+scale*radius*math.cos(angle), 5)),
                       (.44*scale, length*scale, .24*scale), (tilt, math.degrees(angle), 0))


def make_blockout(key, data, make_spec):
    source = f'references/{key}.svg'
    if not (GALLERY / source).is_file():
        raise FileNotFoundError(source)
    spec = make_spec(key.title(), source)
    assess = spec['preSpecAssessment']
    spec['assumptions'] = ['Single original illustration; hidden surfaces and depth are designed, not measured.']
    spec['suitability'] = 'conditional'
    spec['lookDevTargets']['materialPass']['referencePbrExtraction'].update(
        requiredWhenSourceImagePresent=False,
        acceptedLimitation='The input is authored SVG line art. Paint color is visible; physical roughness, normal, and height maps are not observable.')
    spec['lightingFromPhoto'] = [
        'Stylized key: upper camera-left, warm tone with ACES exposure.',
        'Soft overhead fill, cooler than the key; maintain a visible shadow side.',
        'Cool rear rim, with a contact shadow on the ground under the model.',
    ]
    spec['viewEvidence'][0].update(observations=data['criteria'], confidence=.82)
    spec['silhouette'].update(boundingShape=data['criteria'][0], dominantCurves=data['criteria'][1:])
    assess['objectClass'].update(primaryType=key, primaryDomain='object', formLanguage=[data['form']],
                                 structureKind=[data['structure']], motionPotential=[data['motion']],
                                 materialFamilies=list(data['palette']), notes='The target is an illustrated physical prop, not a photographed or humanoid subject.')
    assess['complexity'].update(tier='moderate', reasoning=data['criteria'])
    assess['complexity']['scores'].update(silhouetteComplexity=2, componentCount=2, hierarchyDepth=1,
        repetitionDensity=2 if key == 'succulent' else 1, materialLayerCount=2, localDetailDensity=1,
        occlusionRisk=1, actionReadinessNeed=2 if key in ('lamp', 'robot') else 0)
    assess['specDepthDecision'].update(requiredDepth='moderate', minimumComponentLevels=['macro', 'meso'],
        needsActionReadyHierarchy=key in ('lamp', 'robot'),
        rationale='Capture the overall shape and separable visible assemblies; use flat painted color regions only at blockout.')
    component_template = spec['componentTree'][0]
    material_template = spec['materials'][0]
    components, details, materials = [], [], []
    parts = [*data['parts'], *(rosette_parts() if key == 'succulent' else ())]
    base_id, _, _, base, *_ = parts[0]
    for idx, (cid, geometry, material, pos, size, *options) in enumerate(parts):
        component = deepcopy(component_template)
        degrees = (options[0] or (0, 0, 0)) if options else (0, 0, 0)
        topology = 'continuous-sculpt' if geometry in ('ellipsoid', 'sphere') else 'assembled-solid'
        parent = None if idx == 0 or geometry in ('cylinder', 'cone', 'capsule') else base_id
        local_pos = [round(c - b, 5) for c, b in zip(pos, base)] if parent else pos
        component.update(id=cid, name=cid, role='body', parent=parent, primitive=geometry,
                         topologyClass=topology, level='macro' if idx < 4 else 'meso',
                         importance=.85 if idx < 4 else .65, confidence=.82,
                         topologyRationale=(f'The {cid} is a separate {geometry} volume read from the illustration; its initial shell omits sub-part surface relief.'),
                         material=material, materialLayers=[material], fidelityTier='blockout',
                         localFeatures=[], details=[])
        component.update(dimensions=dict(zip(('width', 'height', 'depth'), size), units='relative', confidence=.78),
                         transform={'position': local_pos, 'scale': size, 'rotation': [math.radians(x) for x in degrees]})
        color, roughness, _ = data['palette'][material]
        rgb = tuple(int(color[i:i+2], 16) for i in (1, 3, 5))
        dark = tuple(round(channel*.78) for channel in rgb)
        material_class = {'graphite': 'metal', 'enamel': 'metal', 'clay': 'ceramic',
                          'basalt': 'stone', 'plaster': 'stone', 'lantern': 'glass',
                          'roof': 'metal', 'navy': 'metal'}.get(material, 'unknown')
        component['colorMaterialRecipe'] = {
            'dominantAlbedo': f'rgba({rgb[0]}, {rgb[1]}, {rgb[2]}, 1)',
            'secondaryAlbedo': f'rgba({dark[0]}, {dark[1]}, {dark[2]}, 1)',
            'materialClass': material_class, 'materialClassConfidence': .79 if material_class != 'unknown' else .5,
            'roughness': roughness, 'evidenceRefs': ['full-object'],
        }
        component['actionProfile']['animationRole'] = 'rigid-prop'
        if parent and set(cid.split('-')) & {'arm', 'leg', 'root'}:
            x, y, z = local_pos
            component['attachment'] = {
                'parentId': parent, 'contactType': 'socket-joint', 'localStart': [x, y+size[1]/2, z],
                'localEnd': [x, y-size[1]/2, z], 'embedDepth': .025, 'gapTolerance': .04,
                'evidenceRefs': ['full-object'],
            }
        component['actionProfile']['destruction'].update(fractureGroup=cid, debrisMaterial=material)
        component['actionProfile']['collider']['scale'] = size
        if len(options) > 1:
            component['geometryDescriptor']['latheProfile'] = {'points': options[1], 'segments': options[2] if len(options) > 2 else 24}
        for index, text in enumerate(data['details'].get(cid, []), 1):
            feature = f'{cid}-detail-{index}'
            component['localFeatures'].append({'id': feature, 'description': text, 'evidenceRefs': ['full-object']})
            details.append({'id': feature, 'kind': 'contour' if index == 1 else 'linework', 'description': text,
                            'mapsTo': {'kind': 'component.localFeatures', 'ref': f'{cid}/{feature}'}})
        components.append(component)
    for material_id, (color, roughness, metalness) in data['palette'].items():
        material = deepcopy(material_template)
        material.update(id=material_id, name=material_id, baseColor=color, color=color)
        rgb = tuple(int(color[i:i+2], 16) for i in (1, 3, 5))
        shadow = '#' + ''.join(f'{round(channel*.92):02X}' for channel in rgb)
        highlight = '#' + ''.join(f'{round(channel+(255-channel)*.08):02X}' for channel in rgb)
        material['albedo'].update(dominant=color, secondary=[shadow, highlight])
        material['colorVariation'].update(palette=[shadow, color, highlight], amplitude=.12, heightCorrelation=.12)
        material['roughness']['base'] = roughness
        material['metalness']['base'] = metalness
        material['localOverrides'] = [{
            'id': 'edge-response', 'mask': 'edge', 'roughness': min(.95, roughness + .08),
            'description': 'Authored rim and seam contrast for the next material pass; not reference-derived PBR.',
        }]
        materials.append(material)
    assess['detailInventory'].update(targetMinDetails=9, details=details)
    assess['complexity']['estimatedCounts'].update(macroComponents=4, mesoComponents=len(components)-4,
        microFeatureGroups=len(details), materialLayers=len(materials), repetitionSystems=0)
    contract = spec['qualityContract']
    contract.update(qualityBar='stylized reference study', definitionOfDone=data['criteria'],
                    visualDeltaChecks=data['criteria'], featureGroups=[
        {'id': f'{key}-{i}', 'name': text, 'required': True, 'qualityCriteria': [text],
         'evidenceRefs': ['full-object'], 'failureModes': ['This reference-defining relationship is missing.']}
        for i, text in enumerate(data['criteria'], 1)])
    contract['minimumSpecDepth'].update(macroComponents=4, mesoComponents=3, microFeatureGroups=9, materialLayers=3)
    spec['componentTree'] = components
    spec['materials'] = materials
    spec['featureReviewTargets'] = [
        {'id': group['id'], 'name': group['name'], 'tier': 'critical', 'passIds': ['blockout', 'structural-pass'],
         'minimumScore': .8, 'mustPass': True, 'componentRefs': [comp['id'] for comp in components],
         'evidenceRefs': ['full-object']} for group in contract['featureGroups']]
    spec['qualityTargets']['mustMatch'] = data['criteria']
    spec['actionReadiness']['rootMotionNode'] = base_id
    spec['performanceBudget']['targetTriangles'] = 6000
    for build_pass in spec['buildPasses']:
        build_pass['componentRefs'] = [comp['id'] for comp in components]
    return spec


def main():
    if len(sys.argv) != 2:
        raise SystemExit(f'Usage: {sys.argv[0]} /path/to/img2threejs-skill')
    upstream = Path(sys.argv[1]).expanduser().resolve() / 'forge'
    sys.path.insert(0, str(upstream / 'stage2_spec'))
    from new_sculpt_spec import make_spec

    for key, data in OBJECTS.items():
        out = OUTPUT / f'{key}.json'
        out.write_text(json.dumps(make_blockout(key, data, make_spec), indent=2) + '\n', encoding='utf-8')
        subprocess.run([sys.executable, upstream / 'stage2_spec/validate_sculpt_spec.py', out,
                        '--strict-quality'], cwd=GALLERY, check=True)
        subprocess.run([sys.executable, upstream / 'stage3_build/generate_threejs_factory.py', out,
                        '--pass-id', 'blockout', '--out', OUTPUT / f'{key}.ts', '--force'], cwd=GALLERY, check=True)


if __name__ == '__main__':
    main()
