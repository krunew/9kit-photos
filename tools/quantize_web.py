"""
Weight-only int8 quantization that runs in onnxruntime-web.

onnxruntime's quantize_dynamic() emits ConvInteger, which onnxruntime-web (WASM) does not implement.
This script instead stores each Conv/Gemm/MatMul weight as int8 (per output channel) followed by a
DequantizeLinear node, so the file is ~4x smaller while the maths still runs in float32.

  python tools/quantize_web.py models/w600k_r50.onnx models/w600k_r50_int8.onnx
"""
import sys
import numpy as np
import onnx
from onnx import helper, numpy_helper, version_converter

src, dst = sys.argv[1], sys.argv[2]
model = onnx.load(src)
opset = next(o.version for o in model.opset_import if o.domain in ("", "ai.onnx"))
if opset < 13:  # per-axis DequantizeLinear needs opset 13
    model = version_converter.convert_version(model, 13)
g = model.graph

inits = {i.name: i for i in g.initializer}
weight_ops = {"Conv": 1, "Gemm": 1, "MatMul": 1}   # input index that holds the weight
new_nodes, replaced = [], 0
for node in g.node:
    idx = weight_ops.get(node.op_type)
    if idx is not None and len(node.input) > idx and node.input[idx] in inits:
        name = node.input[idx]
        w = numpy_helper.to_array(inits[name]).astype(np.float32)
        if w.size >= 1024:
            # per-channel symmetric int8: Conv weight is [out, in, kh, kw] -> axis 0;
            # MatMul weight is [in, out] -> axis 1; Gemm depends on transB (insightface uses transB=1 -> axis 0)
            axis = 0
            if node.op_type == "MatMul":
                axis = 1
            elif node.op_type == "Gemm":
                tb = next((a.i for a in node.attribute if a.name == "transB"), 0)
                axis = 0 if tb else 1
            red = tuple(i for i in range(w.ndim) if i != axis)
            scale = np.abs(w).max(axis=red) / 127.0
            scale[scale == 0] = 1.0
            shape = [1] * w.ndim; shape[axis] = -1
            q = np.clip(np.round(w / scale.reshape(shape)), -127, 127).astype(np.int8)
            g.initializer.remove(inits[name])
            g.initializer.extend([
                numpy_helper.from_array(q, name + "_q"),
                numpy_helper.from_array(scale.astype(np.float32), name + "_s"),
                numpy_helper.from_array(np.zeros(scale.shape, np.int8), name + "_z"),
            ])
            new_nodes.append(helper.make_node("DequantizeLinear", [name + "_q", name + "_s", name + "_z"], [name], axis=axis, name=name + "_dq"))
            replaced += 1
    new_nodes.append(node)

del g.node[:]
g.node.extend(new_nodes)
onnx.checker.check_model(model)
onnx.save(model, dst)
print(f"quantized {replaced} weights -> {dst}")
