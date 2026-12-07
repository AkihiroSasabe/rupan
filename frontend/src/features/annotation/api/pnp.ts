import { ApiError, apiUrl } from "../../../lib/api";
import type { Camera, Correspondence, PoseEstimationResult } from "../types";

// Backend API DTO (DTO: Data Transfer Object)
// DTO はデザインパターンの一種で、アプリケーションソフトウェアのサブシステム間でデータを転送するのに使う。
//     今回はフロントエンドとバックエンドで、同一のデータに対する名前を変換 ( imagePoint <-> image_point など)
//     「通信時のデータ形式」と「アプリ内部のデータ形式」を分けるための型。
//     Frontend model
//       ↓
//     API DTO
//       ↓ JSON
//     Backend
//
// 特徴:
//     ロジックを持たない
// メリット:
//     セキュリティの向上: パスワードや機密情報など、クライアントに見せたくないフィールドを省いて安全にデータを渡せる
//     変更への強さ(疎結合): 変更への強さ（疎結合）: データベースの設計や内部のEntityが変わっても、外部に公開しているDTOを分けることで、APIや画面側の予期せぬ破壊的変更を防げる。

type SolvePnpRequestDto = {
  camera: {
    intrinsics: {
      fx: number;
      fy: number;
      cx: number;
      cy: number;
    };
    image_size: {
      width: number;
      height: number;
    };
    distortion: {
      k1: number;
      k2: number;
      p1: number;
      p2: number;
      k3: number;
    };
  };
  correspondences: {
    image_point: {
      x: number;
      y: number;
    };
    object_point: {
      x: number;
      y: number;
      z: number;
    };
  }[];
};

type SolvePnpResponseDto = {
  pose: {
    rotation_matrix: [
      [number, number, number],
      [number, number, number],
      [number, number, number],
    ];

    translation: [number, number, number];
  };
  reprojection_error: {
    mean_px: number;
    rmse_px: number;
    per_point_px: number[];
  };
};

type ErrorResponseDto = {
  error: string;
};

// Promise は、
// 「今はまだ結果がないけれど、あとで成功した結果か失敗した理由を返す約束」
// を表すJavaScript/TypeScriptの仕組み。Promiseには主に3つの状態がある。
//   pending：処理中
//   fulfilled：成功して値が得られた
//   rejected：失敗してエラーになった
export async function solvePnp(
  camera: Camera,
  correspondences: Correspondence[],
  sessionToken?: string,
): Promise<PoseEstimationResult> {
  const request: SolvePnpRequestDto = {
    camera: {
      intrinsics: camera.intrinsics,
      image_size: {
        width: camera.imageSize.width,
        height: camera.imageSize.height,
      },
      distortion: camera.distortion,
    },
    correspondences: correspondences.map((correspondence) => ({
      image_point: {
        x: correspondence.imagePoint.x,
        y: correspondence.imagePoint.y,
      },
      object_point: {
        x: correspondence.objectPoint.x,
        y: correspondence.objectPoint.y,
        z: correspondence.objectPoint.z,
      },
    })),
  };

  const response = await fetch(apiUrl("/api/v1/pnp"), {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(sessionToken ? { Authorization: `Bearer ${sessionToken}` } : {}),
    },
    body: JSON.stringify(request),
    signal: AbortSignal.timeout(20_000),
  });

  if (!response.ok) {
    let message = `PnP request failed: ${response.status}`;
    try {
      const errorBody: ErrorResponseDto = await response.json();
      message = errorBody.error;
    } catch {
      // JSON error bodyではなかった場合は、
      // HTTP statusをそのまま使う。
    }
    throw new ApiError(response.status, message);
  }
  const data: SolvePnpResponseDto = await response.json();
  return {
    pose: {
      rotationMatrix: data.pose.rotation_matrix,
      translation: data.pose.translation,
    },
    reprojectionError: {
      meanPx: data.reprojection_error.mean_px,
      rmsePx: data.reprojection_error.rmse_px,
      perPointPx: data.reprojection_error.per_point_px,
    },
  };
}
