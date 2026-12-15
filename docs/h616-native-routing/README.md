# H616 native routing tooling gallery

These are the 11 completed AM3352 routes freshly solved by [Blacksmith run 49588816672](https://github.com/tscircuit/bus-lanes-solver/actions/runs/49588816672), at head `31599817211e3e4819c52a3781c8a4a0cb1d409a` with base/controller `0e56f1a84fad9c6195e90bfd2ade06c349b1cba3`. Each has 47/47 connections, passes copper DRC and its declared length matching, pair skew and coupling checks. Fixed FanoutSolver copper is retained.

The exporter revalidated all 11 successful retained outputs before writing any image. Every PNG was opened and inspected. See the validation, visual-inspection and hash manifests alongside the images.

This gallery is not a final-revision paired performance comparison. The subsequent optional scoring-budget API preserves its default of 128 candidates; the workflow labeling change does not alter routing. A fresh final-revision paired base/head run with 3,600 seconds per solver/sample remains required before merge. No speedup is claimed.

## above

![above](above-solved.png)

## control-inner1

![control-inner1](control-inner1-solved.png)

## control

![control](control-solved.png)

## inner-layers-above

![inner-layers-above](inner-layers-above-solved.png)

## inner-layers-complete-ca

![inner-layers-complete-ca](inner-layers-complete-ca-solved.png)

## inner-layers-left

![inner-layers-left](inner-layers-left-solved.png)

## inner-layers-right

![inner-layers-right](inner-layers-right-solved.png)

## inner-layers

![inner-layers](inner-layers-solved.png)

## left

![left](left-solved.png)

## outer-layers

![outer-layers](outer-layers-solved.png)

## right

![right](right-solved.png)

