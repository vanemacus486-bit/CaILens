"""Guard against BitmapDrawable loading an adaptive icon XML at startup."""
from pathlib import Path
import xml.etree.ElementTree as ET

root = Path(__file__).resolve().parent / 'res'
ns = '{http://schemas.android.com/apk/res/android}'
for background in root.glob('drawable/launch_background*.xml'):
    for bitmap in ET.parse(background).iter('bitmap'):
        reference = bitmap.get(ns + 'src')
        kind, name = reference.removeprefix('@').split('/')
        variants = [p for p in root.glob(f'{kind}*/{name}.*') if p.is_file()]
        assert variants, f'{background.name}: missing {reference}'
        assert all(p.suffix == '.png' for p in variants), (
            f'{background.name}: bitmap source must resolve to PNG in every configuration: {variants}'
        )
print('PASS: startup bitmap resources resolve to PNG in every configuration')
