"""Run with the Studio Python environment from repository root."""
from pathlib import Path
import sys
import tempfile
import unittest
import numpy as np
from PIL import Image
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/"tools/studio"))
from panels import decompose, panels, cuts_evidence

class PanelTests(unittest.TestCase):
    def test_geometry(self):
        a=np.random.default_rng(1).integers(15,105,(600,800),dtype=np.uint8)
        self.assertFalse(list(panels(a)))
        a[:,400:]+=150
        self.assertEqual([b for b,_ in panels(a)],[(0,0,400,600),(400,0,400,600)])
        self.assertFalse(list(panels(a[:80])))
    def test_protected_seam(self):
        region=dict(x=.42,y=.2,width=.2,height=.3)
        self.assertTrue(cuts_evidence((0,0,400,600),(600,800),[region]))
        self.assertFalse(cuts_evidence((0,0,600,600),(600,800),[region]))
        self.assertFalse(cuts_evidence((500,0,300,600),(600,800),[region]))

    def test_shared_detail(self):
        with tempfile.TemporaryDirectory() as temp:
            p=Path(temp)
            a=np.random.default_rng(2).integers(10,115,(350,450),dtype=np.uint8)
            b=np.random.default_rng(3).integers(150,245,(350,450),dtype=np.uint8)
            assets=[]
            for key,data in [('pair',np.hstack([a,b])),('print',a+10),('plain',b)]:
                file=p/(key+".png")
                Image.fromarray(data).save(file)
                assets.append(dict(id=key,sha256=key,path=str(file),mediaKind="image"))
            r=decompose(dict(cacheDir=temp,assets=assets,composites=['pair']))
            self.assertEqual(len(r['children']),2)
            child_ids={child['id'] for child in r['children'] if child['derivation']['parentId']=='pair'}
            self.assertTrue(any('print' in m['ids'] and child_ids.intersection(m['ids']) for m in r['matches']))
            self.assertFalse(any('print' in m['ids'] and 'pair' in m['ids'] for m in r['matches']))
            self.assertFalse(any('plain' in m['ids'] and 'print' in m['ids'] for m in r['matches']))

if __name__=="__main__":
    unittest.main()



