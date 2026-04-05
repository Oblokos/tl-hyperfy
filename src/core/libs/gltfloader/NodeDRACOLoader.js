import fs from 'fs/promises'
import path from 'path'
import vm from 'node:vm'
import { createRequire } from 'node:module'
import {
  BufferAttribute,
  BufferGeometry,
  Color,
  ColorManagement,
  LinearSRGBColorSpace,
  Loader,
  SRGBColorSpace,
} from 'three'

const require = createRequire(import.meta.url)
const DECODER_PATH = require.resolve('three/examples/jsm/libs/draco/gltf/draco_decoder.js')

let decoderModulePromise

async function loadDecoderModule() {
  if (decoderModulePromise) return decoderModulePromise

  decoderModulePromise = (async () => {
    const code = await fs.readFile(DECODER_PATH, 'utf8')
    const module = { exports: {} }
    const context = {
      module,
      exports: module.exports,
      require,
      __dirname: path.dirname(DECODER_PATH),
      __filename: DECODER_PATH,
      console,
      process,
      globalThis,
      setTimeout,
      clearTimeout,
      TextDecoder,
      TextEncoder,
      performance,
      URL,
    }

    vm.runInNewContext(code, context, { filename: DECODER_PATH })

    const DracoDecoderModule = module.exports
    return DracoDecoderModule()
  })()

  return decoderModulePromise
}

export class NodeDRACOLoader extends Loader {
  constructor(manager) {
    super(manager)
    this.defaultAttributeIDs = {
      position: 'POSITION',
      normal: 'NORMAL',
      color: 'COLOR',
      uv: 'TEX_COORD',
    }
    this.defaultAttributeTypes = {
      position: 'Float32Array',
      normal: 'Float32Array',
      color: 'Float32Array',
      uv: 'Float32Array',
    }
  }

  preload() {
    loadDecoderModule()
    return this
  }

  decodeDracoFile(
    buffer,
    callback,
    attributeIDs,
    attributeTypes,
    vertexColorSpace = LinearSRGBColorSpace,
    onError = () => {}
  ) {
    const taskConfig = {
      attributeIDs: attributeIDs || this.defaultAttributeIDs,
      attributeTypes: attributeTypes || this.defaultAttributeTypes,
      useUniqueIDs: !!attributeIDs,
      vertexColorSpace,
    }

    this.decodeGeometry(buffer, taskConfig).then(callback).catch(onError)
  }

  async decodeGeometry(buffer, taskConfig) {
    const draco = await loadDecoderModule()
    const decoder = new draco.Decoder()

    try {
      const geometryType = decoder.GetEncodedGeometryType(new Int8Array(buffer))
      let dracoGeometry
      let decodingStatus

      if (geometryType === draco.TRIANGULAR_MESH) {
        dracoGeometry = new draco.Mesh()
        decodingStatus = decoder.DecodeArrayToMesh(new Int8Array(buffer), buffer.byteLength, dracoGeometry)
      } else if (geometryType === draco.POINT_CLOUD) {
        dracoGeometry = new draco.PointCloud()
        decodingStatus = decoder.DecodeArrayToPointCloud(new Int8Array(buffer), buffer.byteLength, dracoGeometry)
      } else {
        throw new Error('THREE.DRACOLoader: Unexpected geometry type.')
      }

      if (!decodingStatus.ok() || dracoGeometry.ptr === 0) {
        throw new Error(`THREE.DRACOLoader: Decoding failed: ${decodingStatus.error_msg()}`)
      }

      const geometry = new BufferGeometry()

      for (const attributeName in taskConfig.attributeIDs) {
        const attributeType = globalThis[taskConfig.attributeTypes[attributeName]]
        let attribute
        let attributeID

        if (taskConfig.useUniqueIDs) {
          attributeID = taskConfig.attributeIDs[attributeName]
          attribute = decoder.GetAttributeByUniqueId(dracoGeometry, attributeID)
        } else {
          attributeID = decoder.GetAttributeId(dracoGeometry, draco[taskConfig.attributeIDs[attributeName]])
          if (attributeID === -1) continue
          attribute = decoder.GetAttribute(dracoGeometry, attributeID)
        }

        const result = decodeAttribute(draco, decoder, dracoGeometry, attributeName, attributeType, attribute)
        const bufferAttribute = new BufferAttribute(result.array, result.itemSize)

        if (attributeName === 'color') {
          assignVertexColorSpace(bufferAttribute, taskConfig.vertexColorSpace)
          bufferAttribute.normalized = (result.array instanceof Float32Array) === false
        }

        geometry.setAttribute(attributeName, bufferAttribute)
      }

      if (geometryType === draco.TRIANGULAR_MESH) {
        geometry.setIndex(new BufferAttribute(decodeIndex(draco, decoder, dracoGeometry), 1))
      }

      draco.destroy(dracoGeometry)
      return geometry
    } finally {
      draco.destroy(decoder)
    }
  }
}

function decodeIndex(draco, decoder, dracoGeometry) {
  const numFaces = dracoGeometry.num_faces()
  const numIndices = numFaces * 3
  const byteLength = numIndices * 4
  const ptr = draco._malloc(byteLength)

  decoder.GetTrianglesUInt32Array(dracoGeometry, byteLength, ptr)
  const index = new Uint32Array(draco.HEAPF32.buffer, ptr, numIndices).slice()
  draco._free(ptr)

  return index
}

function decodeAttribute(draco, decoder, dracoGeometry, attributeName, attributeType, attribute) {
  const numComponents = attribute.num_components()
  const numPoints = dracoGeometry.num_points()
  const numValues = numPoints * numComponents
  const byteLength = numValues * attributeType.BYTES_PER_ELEMENT
  const dataType = getDracoDataType(draco, attributeType)
  const ptr = draco._malloc(byteLength)

  decoder.GetAttributeDataArrayForAllPoints(dracoGeometry, attribute, dataType, byteLength, ptr)
  const array = new attributeType(draco.HEAPF32.buffer, ptr, numValues).slice()
  draco._free(ptr)

  return {
    name: attributeName,
    array,
    itemSize: numComponents,
  }
}

function getDracoDataType(draco, attributeType) {
  switch (attributeType) {
    case Float32Array:
      return draco.DT_FLOAT32
    case Int8Array:
      return draco.DT_INT8
    case Int16Array:
      return draco.DT_INT16
    case Int32Array:
      return draco.DT_INT32
    case Uint8Array:
      return draco.DT_UINT8
    case Uint16Array:
      return draco.DT_UINT16
    case Uint32Array:
      return draco.DT_UINT32
  }
}

function assignVertexColorSpace(attribute, inputColorSpace) {
  if (inputColorSpace !== SRGBColorSpace) return

  const color = new Color()

  for (let i = 0, il = attribute.count; i < il; i++) {
    color.fromBufferAttribute(attribute, i)
    ColorManagement.toWorkingColorSpace(color, SRGBColorSpace)
    attribute.setXYZ(i, color.r, color.g, color.b)
  }
}
