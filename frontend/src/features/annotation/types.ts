export type Point2 = {
  x: number;
  y: number;
};

export type Point3 = {
  x: number;
  y: number;
  z: number;
};

export type Correspondence = {
  id: number;
  imagePoint: Point2;
  objectPoint: Point3;
};
