import unittest
from cyber_rt import cyber_ports
from cpp_contracts import inherited_contracts, index_sources


class MessagingTest(unittest.TestCase):
    def ports(self, text, calls, configs=None):
        ledger=[dict(ref=i,evidence={'from':'Worker::step','fromFile':'worker.cc','to':expr,'lines':[n,n]})
                for i,(n,expr) in enumerate(calls,1)]
        return cyber_ports(ledger,{'worker.cc':text},{'worker.cc':1},lambda p:'component',
                           configs or {},lambda f,n:(f,n))

    def test_flag_routes_and_bound_writes(self):
        text="""DEFINE_string(feed, "/sample", "input");
if (FLAGS_guard) {
  input.channel_name = FLAGS_feed;
  reader_ = node_->CreateReader<Sample>(input, handler);
} else {
  writer_ = node_->CreateWriter<Sample>(FLAGS_feed);
}
writer_->Write(sample);
file_->Write(bytes);"""
        ports,missing=self.ports(text,[(4,'node_->CreateReader<Sample>'),(6,'node_->CreateWriter<Sample>'),
                                       (8,'writer_->Write'),(9,'file_->Write')])
        self.assertFalse(missing)
        self.assertEqual([p['channel'] for p in ports],['/sample','/sample'])
        self.assertIn(('worker.cc',3),ports[0]['refs'])
        self.assertEqual(ports[1]['operations'],[2,3])
        self.assertIn('FLAGS_guard',ports[0]['conditions'])
        self.assertIn('!FLAGS_guard',ports[1]['conditions'])

    def test_configuration_ambiguity_and_attributes(self):
        text="""attr.set_channel_name(conf.topics().feed());
out_ = node_->CreateWriter<Signal>(attr);"""
        calls=[(2,'node_->CreateWriter<Signal>')]
        configs={'one':'feed: "/first"'}
        ports,_=self.ports(text,calls,configs)
        self.assertEqual(ports[0]['channel'],'/first')
        self.assertIn(('one',1),ports[0]['refs'])
        configs['two']='feed: "/second"'
        ports,missing=self.ports(text,calls,configs)
        self.assertFalse(ports[0]['channel'])
        self.assertEqual(missing,[1])

    def test_unlabelled_configs_stay_in_the_source_tree(self):
        path='unit/worker.cc'
        text='out_ = node_->CreateWriter<Signal>(cfg.topics().feed());'
        calls=[dict(ref=1,evidence={'from':'Worker::init','fromFile':path,
                                    'to':'node_->CreateWriter<Signal>','lines':[1,1]})]
        configs={'unit/conf/a.pb.txt':'feed: "/local"', 'other/conf/a.pb.txt':'feed: "/remote"'}
        ports,_=cyber_ports(calls,{path:text},{path:1},lambda p:'unit' if p==path else '',
                            configs,lambda f,n:(f,n))
        self.assertEqual(ports[0]['channel'],'/local')
        self.assertIn(('unit/conf/a.pb.txt',1),ports[0]['refs'])

    def test_multiple_writer_factories_do_not_claim_write(self):
        text='out_ = node_->CreateWriter<Data>("/a");\nout_ = node_->CreateWriter<Data>("/b");\nout_->Write(x);'
        ports,_=self.ports(text,[(1,'node_->CreateWriter<Data>'),(2,'node_->CreateWriter<Data>'),(3,'out_->Write')])
        self.assertEqual([p['operations'] for p in ports],[[1],[2]])

    def test_inherited_receiver_requires_unambiguous_declaration(self):
        code={'unit.cc':'worker_->sample();','unit.h':'class Unit : public Base {\n};',
              'base.h':'class Base {\n std::shared_ptr<Device> worker_;\n};',
              'device.h':'class Device {\n virtual void sample() = 0;\n};'}
        record={'ref':1,'disposition':'not selected by interface or cross-file name filter',
                'evidence':{'from':'Unit::step','to':'worker_->sample','fromFile':'unit.cc'}}
        def inspect():
            keys={p:i for i,p in enumerate(code,1)}
            sources,siblings=index_sources(code,keys,lambda p:'fixture')
            return list(inherited_contracts([record],sources,siblings,keys,lambda f,n:(f,n),set()))
        self.assertEqual(inspect()[0]['operation'],'Device::sample')
        code['duplicate.h']=code['base.h']
        self.assertEqual(inspect(),[])
