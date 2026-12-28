// A trimmed copy of what `strapi ts:generate-types` writes to types/generated/contentTypes.d.ts
// (and components.d.ts), for type tests that need an app's own content types. Strapi imports
// these from '@strapi/strapi', which re-exports '@strapi/types'.
import type { Schema, Struct } from '@strapi/types';

export interface AdminRole extends Struct.CollectionTypeSchema {
  collectionName: 'admin_roles';
  info: { displayName: 'Role'; pluralName: 'roles'; singularName: 'role' };
  attributes: {
    code: Schema.Attribute.String & Schema.Attribute.Required & Schema.Attribute.Unique;
    name: Schema.Attribute.String & Schema.Attribute.Required & Schema.Attribute.Unique;
    users: Schema.Attribute.Relation<'manyToMany', 'admin::user'>;
  };
}

export interface AdminUser extends Struct.CollectionTypeSchema {
  collectionName: 'admin_users';
  info: { displayName: 'User'; pluralName: 'users'; singularName: 'user' };
  attributes: {
    email: Schema.Attribute.Email & Schema.Attribute.Required & Schema.Attribute.Private;
    firstname: Schema.Attribute.String;
    isActive: Schema.Attribute.Boolean & Schema.Attribute.DefaultTo<false>;
    roles: Schema.Attribute.Relation<'manyToMany', 'admin::role'>;
  };
}

export interface ApiInvoiceInvoice extends Struct.CollectionTypeSchema {
  collectionName: 'invoices';
  info: { displayName: 'Invoice'; pluralName: 'invoices'; singularName: 'invoice' };
  attributes: {
    attachments: Schema.Attribute.Media<'files' | 'images', true>;
    number: Schema.Attribute.String;
    pdf: Schema.Attribute.Media<'files'>;
    seo: Schema.Attribute.Component<'shared.seo', false>;
  };
}

export interface PluginUsersPermissionsRole extends Struct.CollectionTypeSchema {
  collectionName: 'up_roles';
  info: { displayName: 'Role'; pluralName: 'roles'; singularName: 'role' };
  attributes: {
    name: Schema.Attribute.String & Schema.Attribute.Required;
    type: Schema.Attribute.String & Schema.Attribute.Unique;
    users: Schema.Attribute.Relation<'oneToMany', 'plugin::users-permissions.user'>;
  };
}

export interface PluginUsersPermissionsUser extends Struct.CollectionTypeSchema {
  collectionName: 'up_users';
  info: { displayName: 'User'; pluralName: 'users'; singularName: 'user' };
  attributes: {
    confirmed: Schema.Attribute.Boolean & Schema.Attribute.DefaultTo<false>;
    email: Schema.Attribute.Email & Schema.Attribute.Required;
    role: Schema.Attribute.Relation<'manyToOne', 'plugin::users-permissions.role'>;
    username: Schema.Attribute.String & Schema.Attribute.Required & Schema.Attribute.Unique;
  };
}

export interface SharedSeo extends Struct.ComponentSchema {
  collectionName: 'components_shared_seos';
  info: { displayName: 'SEO' };
  attributes: {
    metaImage: Schema.Attribute.Media<'images'>;
    metaTitle: Schema.Attribute.String;
  };
}

declare module '@strapi/types' {
  export module Public {
    export interface ContentTypeSchemas {
      'admin::role': AdminRole;
      'admin::user': AdminUser;
      'api::invoice.invoice': ApiInvoiceInvoice;
      'plugin::users-permissions.role': PluginUsersPermissionsRole;
      'plugin::users-permissions.user': PluginUsersPermissionsUser;
    }
    export interface ComponentSchemas {
      'shared.seo': SharedSeo;
    }
  }
}
