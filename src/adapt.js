/**
 * 兼容层：把旧写法（根级 render + 原始 JSON Schema 形式的 parameters）
 * 转成当前 DSH 的 defineTool 形状：
 *   parameters: { 属性名: 值 schema, required?: true }
 *   output: { schema, render }
 *
 * 为什么不在 tool.js 里改：那一份工具定义同时被 73 条测试和命令行入口用着，
 * 测试断言的是旧形状。适配只放在 DSH 入口这一层，能力和测试都不用动。
 *
 * 换算规则：
 *   - 根节点的 {type:"object", properties} 展开成属性表；根上的 required 数组丢弃
 *     （新版是每个属性自己写 required: true）。
 *   - required: false 直接删掉（新版只认 true）。
 *   - 对象必须显式写 additionalProperties，缺的补 false。
 */

/** 一条值 schema：递归补 required / additionalProperties。 */
export function toValueSpec(spec) {
  if (!spec || typeof spec !== "object" || Array.isArray(spec)) return spec;
  const next = { ...spec };
  const required = next.required === true;
  delete next.required;
  if (required) next.required = true;

  if (next.type === "object") {
    if (typeof next.additionalProperties !== "boolean") next.additionalProperties = false;
    if (next.properties && typeof next.properties === "object") {
      const map = {};
      for (const [key, value] of Object.entries(next.properties)) map[key] = toValueSpec(value);
      next.properties = map;
    }
  }
  if (next.type === "array" && next.items) next.items = toValueSpec(next.items);
  if (Array.isArray(next.oneOf)) next.oneOf = next.oneOf.map(toValueSpec);
  return next;
}

/** 旧的 parameters（原始 JSON Schema）→ 新的属性表。 */
export function toParameterMap(schema) {
  const properties = schema && typeof schema === "object" ? schema.properties : undefined;
  if (!properties || typeof properties !== "object") return {};
  const map = {};
  for (const [key, value] of Object.entries(properties)) map[key] = toValueSpec(value);
  return map;
}

/** 旧定义的 options → defineTool 认识的形状。 */
export function adaptDefinition(definition) {
  if (!definition || typeof definition !== "object") return definition;
  const { parameters, render, ...rest } = definition;
  return {
    ...rest,
    parameters: toParameterMap(parameters),
    output: {
      // 输出不设硬 schema：execute 的返回值本来就要给 render 用，
      // 卡一道 schema 只会让多一个字段就报错。
      schema: { type: "json" },
      render: typeof render === "function" ? render : (_args, value) => [{ type: "text", text: String(value) }],
    },
  };
}

/** 包一层：createPatrolTools 拿到的 defineTool 就是适配过的那个。 */
export function defineToolAdapter(defineTool) {
  return (definition) => defineTool(adaptDefinition(definition));
}
