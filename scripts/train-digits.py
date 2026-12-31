"""Optional model rebuild. Pass the extracted mnist@1.1.0 package directory.
Run from the repo root with numpy and scikit-learn. Vercel only serves the output.
"""
import json
import sys
from pathlib import Path

import numpy as np
from sklearn.neural_network import MLPClassifier
from sklearn.model_selection import train_test_split

samples, labels = [], []
for label in range(10):
    path = Path(sys.argv[1]) / f"src/digits/{label}.json"
    images = np.array(json.loads(path.read_text())["data"]).reshape(-1, 28, 28)
    for image in images:
        ink = image > 0.35
        y, x = np.where(ink)
        if not len(x):
            continue
        crop = ink[y.min():y.max()+1, x.min():x.max()+1]
        # Same centre sampling as public/digits.js.
        rows = ((np.arange(20) + .5) * crop.shape[0] / 20).astype(int)
        cols = ((np.arange(16) + .5) * crop.shape[1] / 16).astype(int)
        samples.append(crop[np.ix_(rows, cols)].ravel())
        labels.append(label)

x, test, y, expected = train_test_split(np.array(samples, np.float32), labels,
                                        test_size=.1, random_state=42, stratify=labels)
net = MLPClassifier(hidden_layer_sizes=(96,), random_state=42, max_iter=80)
net.fit(x, y)
layers = []
for weights, bias in zip(net.coefs_, net.intercepts_):
    scale = float(np.abs(weights).max()) / 127
    packed = np.rint(weights / scale).astype(np.int8)
    weights[:] = packed * scale
    layers.append(dict(scale=scale, weights=packed.ravel().tolist(), bias=bias.tolist()))
print('Held-out single digit accuracy', net.score(test, expected))
Path("public/vendor/digits/model.json").write_text(json.dumps(layers, separators=(',', ':')) + '\n')
