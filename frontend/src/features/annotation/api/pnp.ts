import type { CameraIntrinsics, Correspondence, Pose } from "../types";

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
  camera_intrinsics: {
    fx: number;
    fy: number;
    cx: number;
    cy: number;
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
};

type ErrorResponseDto = {
  error: string;
};

export async function solvePnp(
  camera_intrinsics: CameraIntrinsics,
  correspondences: Correspondence[],
): Promise<Pose> {
  const request: SolvePnpRequestDto = {
    camera_intrinsics,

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

  const response = await fetch("/api/v1/pnp", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify(request),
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
    throw new Error(message);
  }
  const data: SolvePnpResponseDto = await response.json();
  return {
    rotationMatrix: data.pose.rotation_matrix,
    translation: data.pose.translation,
  };
}
