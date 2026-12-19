import tempfile
import unittest
from pathlib import Path
from launch_graph import launch_graph, parse_xml
from interface_index import compatible


class LaunchTest(unittest.TestCase):
    def test_include_scope_and_remap(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root/'start.xml').write_text('''<launch>
                <group if="$(var live)">
                <push-ros-namespace namespace="plant"/>
                <include file="$(find-pkg-share sensors)/child.xml"><arg name="dest" value="input"/></include>
                </group>
                <node pkg="reader"><remap from="in" to="outside"/></node>
                </launch>''')
            (root/'child.xml').write_text('''<launch>
                <arg name="dest" default="unused"/>
                <node pkg="writer"><remap from="out" to="$(var dest)"/></node>
                </launch>''')
            data = launch_graph(root,'start.xml',{'sensors':'.'})
            a,b = data['nodes']
            self.assertEqual(a['remaps']['out'][0], '/plant/input')
            self.assertEqual(a['conditions'], ['if $(var live)'])
            self.assertEqual(b['remaps']['in'][0], '/outside')
            self.assertEqual(len(a['loc']), 3)

    def test_types_and_external_entities(self):
        self.assertFalse(compatible('one::Reading','two::Reading'))
        self.assertTrue(compatible('one::Reading','Reading'))
        with tempfile.TemporaryDirectory() as tmp:
            path=Path(tmp)/'input.xml'
            path.write_text('<!DOCTYPE launch SYSTEM "unused"><launch/>')
            with self.assertRaises(ValueError):
                parse_xml(path)

    def test_initializer_and_namespace_alias_preserve_publish_use(self):
        import json
        from interface_index import main, sha
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp)/'source'
            (root/'sample').mkdir(parents=True)
            (root/'sample/package.xml').write_text('<package/>')
            (root/'launch.xml').write_text('<launch/>')
            path='sample/writer.cpp'
            (root/path).write_text('''namespace api {
struct Sample { using Message = data::Sample; static constexpr char name[] = "/samples"; };
}
namespace local { using Output = api::Sample; }
Writer::Writer(): output_(node.create_publisher<local::Output>()) {}
void Writer::write() { output_->publish(sample); }
''')
            manifest={str(f.relative_to(root)):dict(sha256=sha(f.read_bytes()),pkg='sample',func=[])
                      for f in root.rglob('*') if f.is_file()}
            ledger=[dict(ref=i,trace=str(i),evidence=dict(fromFile=path,kind='interface',
                     lines=[i+4,i+4],to=expr)) for i,expr in enumerate(['node.create_publisher','output_->publish'],1)]
            scan=dict(files=[dict(path=path)],ledger=ledger,sites=[],callers=[[1,path,'Writer']])
            baseline=dict(scan,roles=[dict(key='writer',callers=[1])],edges=[])
            inputs=[Path(tmp)/name for name in ['manifest','scan','baseline']]
            for file,data in zip(inputs,[manifest,scan,baseline]):
                file.write_text(json.dumps(data))
            dest=Path(tmp)/'index'
            main(root,'launch.xml',*inputs,dest)
            port,=json.loads(dest.read_text())['interfaces']['ports']
            self.assertEqual(port['channel'],'/samples')
            self.assertEqual(port['refs'],[1,3,2])
