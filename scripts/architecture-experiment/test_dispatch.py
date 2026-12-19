import tempfile
import unittest
from pathlib import Path

from cpp_contracts import actions, contracts, index_sources
from launch_graph import launch_graph


class DispatchTests(unittest.TestCase):
    def test_static_includes_only_and_no_execution(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root/'start.py').write_text("""
def generate_launch_description():
    raise_if_executed()
    folder = get_package_share_directory('fixture')
    ld = LaunchDescription()
    ld.add_action(IncludeLaunchDescription(PythonLaunchDescriptionSource(os.path.join(folder,'child.py'))))
    return ld
""")
            (root/'child.py').write_text("""
def generate_launch_description():
    unused = Node(package='ignored')
    base = [('a', 'b')]
    child = ComposableNode(package='sample', remappings=base+[('input','feed'),('other',unknown)])
    return LaunchDescription([GroupAction([child])])
""")
            graph = launch_graph(root,'start.py',{'fixture':'.'})
            self.assertEqual(len(graph['nodes']), 1)
            node = graph['nodes'][0]
            self.assertEqual(node['pkg'],'sample')
            self.assertEqual(node['remaps']['input'], ['/feed',5])
            self.assertIn('$dynamic',node['remaps']['other'][0])
            self.assertEqual(len(node['loc']),2)

    def test_actions_require_typed_wrapper_or_native_api(self):
        code = {'reader.hpp':'using Job = sample::action::Job;\nusing Handler = tools::SimpleActionServer<Job>;',
                'reader.cpp':'''auto h = std::make_unique<Handler>(node,"run",callback);
                auto client = rclcpp_action::create_client<Job>(node, "run");
                // rclcpp_action::create_client<Job>(node, "comment");
                auto bad = rclcpp_action::create_client<Unknown>(node, "bad");'''}
        keys = {p:i+1 for i,p in enumerate(code)}
        sources, siblings = index_sources(code,keys,lambda p:'fixture')
        ports = list(actions(sources,siblings,keys,lambda f,n:(f,n),lambda p,t:('',[],[]),lambda p:'fixture'))
        self.assertEqual([x['kind'] for x in ports],['action_server','action_client'])
        self.assertEqual(ports[0]['type'],ports[1]['type'])
        self.assertIn(('reader.hpp',1),ports[0]['refs'])

    def test_virtual_dispatch_needs_one_declaration_and_receiver(self):
        code = {'engine.cpp':'units_[index]->sample();', 'engine.hpp':
                'using Units = std::map<int, Reader::Ptr>;\nUnits units_;',
                'reader.hpp':'class Reader {\n virtual int sample() = 0;\n};'}
        item = dict(disposition='not selected by interface or cross-file name filter',ref=1,
                    evidence=dict(to='units_[index]->sample',fromFile='engine.cpp',lines=[1,1]))
        def collect():
            keys = {p:i+1 for i,p in enumerate(code)}
            sources, siblings = index_sources(code,keys,lambda p:'fixture')
            return list(contracts([item],sources,siblings,keys,lambda f,n:(f,n)))
        self.assertEqual(collect()[0]['operation'],'Reader::sample')
        code['other.hpp']=code['reader.hpp']
        self.assertEqual(collect(),[])
        del code['other.hpp']
        code['engine.hpp']='Unrelated units_;'
        self.assertEqual(collect(),[])
