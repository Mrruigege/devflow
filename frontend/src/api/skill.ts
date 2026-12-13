export interface SkillItem {
  id: number;
  code: string;
  name: string;
  description: string;
  contentMd: string;
  sourceType: string;
  sourcePath?: string;
  builtin: boolean;
  enabled: boolean;
  publicVisible?: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export const DEFAULT_SKILL_CONTENT =
  '---\nname: my-skill\ndescription: Skill description\n---\n\n# 规范说明\n';
