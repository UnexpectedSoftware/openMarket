-- Legacy OpenMarket 2017 schema (MySQL 5.x), structure only.
-- Reference for the importer: no data, no counters, no host or database details.

CREATE TABLE `category` (
  `id` int(10) NOT NULL AUTO_INCREMENT,
  `name` varchar(255) DEFAULT NULL,
  PRIMARY KEY (`id`)
) ENGINE=MyISAM DEFAULT CHARSET=latin1;

CREATE TABLE `line` (
  `id` bigint(19) NOT NULL,
  `barcode` varchar(13) NOT NULL,
  `quantity` decimal(10,2) DEFAULT NULL,
  `name` varchar(50) DEFAULT NULL,
  `price` decimal(10,2) DEFAULT NULL,
  PRIMARY KEY (`id`,`barcode`)
) ENGINE=MyISAM DEFAULT CHARSET=latin1;

CREATE TABLE `order` (
  `id` bigint(19) NOT NULL AUTO_INCREMENT,
  `created_at` datetime NOT NULL,
  `total` decimal(10,2) NOT NULL,
  PRIMARY KEY (`id`)
) ENGINE=MyISAM DEFAULT CHARSET=latin1;

CREATE TABLE `product` (
  `category_id` int(10) DEFAULT NULL,
  `barcode` varchar(100) NOT NULL,
  `name` varchar(50) DEFAULT NULL,
  `description` varchar(255) DEFAULT NULL,
  `stock_min` int(10) DEFAULT NULL,
  `price` decimal(10,2) DEFAULT NULL,
  `stock` decimal(10,2) NOT NULL DEFAULT '0.00',
  `base_price` decimal(10,2) DEFAULT NULL,
  `status` varchar(50) DEFAULT NULL,
  `weighted` tinyint(1) DEFAULT '0',
  PRIMARY KEY (`barcode`)
) ENGINE=MyISAM DEFAULT CHARSET=latin1;
