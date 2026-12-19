declare module "jstat" {
  type Density = (x: number, mean: number, std: number) => number;
  const jStat: { normal: { pdf: Density; cdf: Density; inv: Density }; gammaln(x: number): number };
  export default jStat;
}
