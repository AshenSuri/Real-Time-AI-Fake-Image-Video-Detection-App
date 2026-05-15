Place your TensorFlow Lite model here before running a native dev build:

  deepfake_detector_optimized.tflite

The bundled app expects this exact filename (see src/features/detection/tflite/loadModel.ts).
class_names.txt documents label order: index 0 = ai_generated, index 1 = authentic.
